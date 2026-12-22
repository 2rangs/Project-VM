/**
 * TeamDecisionPolicy — the DecisionPolicy the round-simulator drives (Handoff §17).
 *
 * Pipeline per decision: build the zone belief from the view's observation → generate
 * feasible candidates (Action Generator, from a team-only synthetic context) → IGL picks a
 * strategy and re-decides on new info → assign roles → each player picks a command biased
 * by role/strategy/profile → teamwork aligns timing. All randomness flows through the
 * supplied seeded RandomSource, so the same seed yields the same decision sequence.
 *
 * The SpatialQuery and (optional) EconomyEvaluator are CONSTRUCTION dependencies — the
 * per-decision input is only the PolicyView (no WorldState; DECISION-004).
 */
import { annotateRoutes } from "./route-intent.js";
import type {
  ActionCommand,
  DecisionPolicy,
  EconomyEvaluator,
  MapTactics,
  MidControlState,
  MidDecision,
  MoveMode,
  PlayerProfile,
  PolicyDecision,
  PolicyView,
  RandomSource,
  ResolvedMidSidePlan,
  RoleAssignment,
  SpatialQuery,
  TeamStrategy,
  Vector3,
  ZoneId,
  PlantSpotRef,
  PostPlantDecision,
  PostPlantPlan,
  PostPlantPlans,
  RetakeDecision,
  RetakePlan,
  RetakePlans,
} from "@pv/shared-types";
import { planForSpot } from "@pv/shared-types";
import { buildTeamBelief, enemyPressureOnZone, InformationLayer, buildUtilityIntelHypothesis, type CommsLedger, type InfoProfile, type InformationTrace, type UtilityIntelHypothesis, type HypothesisPriors } from "@pv/decision-engine";
import { generateActions, type GenerationResult } from "@pv/action-generator";
import { synthContextFromView } from "./view.js";
import { assignRoles, enemySiteBias, isEco, isPartialBuy, profileFor, reconsider, selectStrategy, type SiteLetter, type StrategyHint } from "./igl.js";
import { DEFAULT_MID_CONTROL_TUNING, decideMidCall, midCallWeight, midControlState, ownControl, stepMidControl, type MidCall } from "./mid-control.js";
import { tendencyLean, type OpponentRead } from "./opponent-model.js";
import { choosePlayerCommand, type PlayerChoice } from "./player-policy.js";
import { applyTeamwork, type TeamworkEntry } from "./teamwork.js";
import { chooseMoveMode, withinEarshot, type MoveIntent } from "./movement.js";
import { BASE_FAKE_RATE, NO_EVIDENCE, rotationCount, updateHitBelief, type HitBelief, type SiteEvidence } from "./hit-belief.js";
import { planUtility } from "./utility.js";
import { planRetakeUtility } from "./retake-utility.js";
import { chooseStrategyByUtility, DEFAULT_IGL_TUNING, newScout, observeScout, StyleMemory, type IglTuning, type RoundScout, type SiteL, type StrategyChoice, type StrategyInputs } from "./igl-utility.js";


/** A gun whose full damage ends this close (metres) fights up close: the shotguns (7–10 m). */
const CLOSE_GUN_MAX_RANGE_M = 12;
export interface TeamPolicyOptions {
  readonly profiles?: ReadonlyMap<string, PlayerProfile>;
  readonly economy?: EconomyEvaluator;
  /**
   * Ability effect lookup (abilityId → primary effectType, e.g. "flash"/"smoke"/"movement").
   * A construction dependency like SpatialQuery: the PolicyView carries ability ids but not their
   * effects, so the policy needs this to coordinate execute utility. Omitted → no util coordination.
   */
  readonly abilityEffect?: (abilityId: string) => string | undefined;
  /**
   * Shop price of a weapon id (credits). The PolicyView carries what each player holds but not what
   * it cost; the save decision needs the value of the gear at stake. Omitted → gear value is unknown
   * and the save is decided on the man count alone.
   */
  readonly weaponPrice?: (weaponId: string) => number | undefined;
  /**
   * Full-damage range of a weapon (metres: the edge of its first damage band). A defender whose gun
   * fights only up close (≤ CLOSE_GUN_MAX_RANGE_M: the shotguns) holds the angle up close
   * (ActionCommand.holdClose). Omitted → nobody does.
   */
  readonly weaponFullDamageRangeM?: (weaponId: string) => number | undefined;
  /**
   * Centre of a zone in the same frame as player positions. Lets a player judge whether a run
   * would be inside an enemy's hearing (the audio circle on the minimap). Omitted → the policy
   * falls back on travel time as a stand-in for distance.
   */
  readonly zonePosition?: (zoneId: string) => Vector3 | undefined;
  /**
   * How far running footsteps carry (world units) — by the game's rule, the spike's blast radius
   * (@pv/game-rules). Omitted → DEFAULT_FOOTSTEP_RADIUS_UNITS.
   */
  readonly footstepRadiusUnits?: number;
  /**
   * The map's tactical data (sites, the way in to each, what a defender watches, smoke targets),
   * derived from the map by @pv/spatial-engine. Omitted → the built-in Ascent tables below.
   */
  readonly tactics?: MapTactics;
  /**
   * Share (0..1) of a zone's standing points with line of sight to a point — how much of the zone
   * the planted spike (and its defuser) can be watched from. With it, a retake reads the exact
   * plant spot (retakeApproach); without it, whole-zone line of sight onto the plant zone.
   */
  readonly pointSight?: (zoneId: string, point: Vector3) => number;
  /**
   * Plant tactics (docs/ENGINE_TRUTH.md §12): post-plant guard orders by plan (on / off the spike,
   * flank watcher, falling back), retake plans (entry, stack / split, save thresholds), ground
   * utility kept for the spike and the defuse denial. Off (default): the calibrated post-plant rules,
   * and the manager's post-plant / retake plans are not read.
   */
  readonly plantTactics?: boolean;
  /**
   * flashCombat (PV9, docs/handoff/abilities2.md §9): emerging blind from an ENEMY smoke counts as an
   * exposure in its own right (utility.ts exposures), so the attack throws a flash onto a watched
   * smoke exit even in a low-info round. Off (default) → the pre-PV9 `contested`-gated behaviour.
   */
  readonly flashCombat?: boolean;
  /** Which plant spot a planted spike lies on (site letter, spot id and kind) — what the post-plant and retake plans are keyed by. */
  readonly plantSpotAt?: (point: Vector3) => PlantSpotRef | null;
  /**
   * Mid control (mid-control.ts, docs/MID_CONTROL.md): the team tracks who holds the map's mid and
   * plays on it — a mid party and split hits on attack, rotations through or round mid on
   * defence. Default FALSE (not yet through the real-roster gate): mid is only a label, as before.
   * Needs `tactics` with a mid area.
   */
  readonly midControl?: boolean;
  /**
   * The information layer (decision-engine information.ts): the team decides on what its players
   * CALLED (and the minimap showed), not on the pooled observation. Default OFF (the pooled picture,
   * the calibrated engine) until the layer passes the real-roster gate; true turns it on. See
   * docs/INFORMATION_LAYER.md and docs/handoff/information-layer.md.
   */
  readonly information?: boolean;
  /** Test hook: replace the information layer's deterministic draws (salt → u in [0,1)). */
  readonly informationDraw?: (salt: string) => number;
  /**
   * Utility-intel (docs/handoff/utility-intel.md): the IGL forms an explicit hypothesis from heard
   * skill sounds (identity-tiered), footsteps, sight and the opponent read, then nudges the opening
   * call and mid-round swing toward the thin site it reads (fake the stacked one, hit the thin one,
   * split on a mid read). Default OFF — with it off no hypothesis is built and the call is
   * byte-identical to the pooled engine. Builds on `information` where that is also on.
   */
  readonly utilityIntel?: boolean;
  /**
   * Eco-defence stack (docs/handoff/attack-closing.md): on a save/eco defence, group a stack onto
   * the site the attack is likeliest to hit BEFORE contact, so the cheap guns meet the entry in a
   * close crossfire (the only way an eco defence steals a round) instead of losing five spread
   * 1v1s. Eco rounds only; a full buy holds its spread angles. Default OFF until gated.
   */
  readonly ecoDefenseStack?: boolean;
  /**
   * Saver hunt (docs/handoff/maps-own-geometry.md, HANDOFF §5 P0-4): after the plant, when the
   * attack reads that the defence has given up the retake (no contact and its own mirror of the
   * defence give-up line puts a retake sub-threshold), 1–2 spare guns leave the spike to dig out
   * the hidden saver instead of booking a detonation — turning a save-round detonation into an
   * elimination and paying the saver's held-angle duels, which pulls the planted-round mix and
   * attack over-performance back toward VCT on the big maps. Keeps spike-sightline watchers.
   * Default OFF until it clears the real-roster Ascent gate.
   */
  readonly saverHunt?: boolean;
  /**
   * Map-aware retake execution (docs/handoff/map-aware-retake.md). With it, the defence's save↔retake
   * decision (retakeViable) no longer uses a single global holder edge κ: κ scales with the planted
   * site's measured retake openness (retakeOpenness — the mean share of the retake entries' standing
   * points with a line onto the spike, from pointSight). Strengthen-open-only: on an OPEN site the
   * retaker can fight onto the spike (high openness) the edge is lower → the defence plays more of
   * those retakes; a covered site keeps the base edge (byte-identical). One global function of a
   * measured geometric quantity; cached per plant zone. Requires pointSight (plantTactics). OFF by
   * default — byte-identical without it.
   */
  readonly mapAwareRetake?: boolean;
}

/** Footstep audio range when none is injected (mirrors game-rules SPIKE_RULES.blastRadiusM = 50 m, a manual approximation). */
export const DEFAULT_FOOTSTEP_RADIUS_UNITS = 5000;
/** Run speed (world units / s) used to turn the footstep radius into a travel time when zone positions are unknown. */
const RUN_UNITS_PER_SEC = 675;
/**
 * Route cost of a zone of attacker ground for a defender moving before the plant, in units of the
 * SAFEST route weight (7 s each): a way round is taken unless it is more than ~20 s longer per zone avoided.
 */
const ENEMY_GROUND_COST = 3;
/** A fake's show is made by this many players ("few"): enough to be heard as a group, not the team. */
const FEINT_SHOW_SIZE = 2;
/** DEFENSE: footsteps count as evidence for this long after they were last heard. */
const NOISE_WINDOW_MS = 4000;
/** DEFENSE: a sighting counts as evidence for this long. */
const SEEN_WINDOW_MS = 8000;
/** ECO DEFENCE: how many defenders a pre-contact eco stack pulls off the other side onto the read site (leaving ≥1 back for info). */
const ECO_STACK_PULL = 2;

/** Strategies that commit to a site execute (where entry utility is worth firing). */
const ATTACK_EXECUTE: ReadonlySet<TeamStrategy> = new Set<TeamStrategy>([
  "aExecute",
  "bExecute",
  "cExecute",
  "fakeAtoB",
  "fakeBtoA",
]);
/** A non-carrier within this run-travel time of the site is "entering" → fire entry util now. */
const ENTRY_WINDOW_MS = 3500;
/** A controller within this window of the site smokes the defender angles ahead of the entry. */
const SMOKE_WINDOW_MS = 7000;
/**
 * Defender sightline zones to smoke per objective site (block vision INTO the site, not the team's
 * own entry path). From the PV-1 tactics KB execute utilityRequirements (a-rafters/a-wine, b-heaven
 * side, mid angles). These two tables are Ascent's and are used only when the policy is built
 * without the map's tactics (TeamPolicyOptions.tactics); with them, both come from the map.
 */
const SMOKE_TARGETS: Readonly<Record<string, readonly string[]>> = {
  // The forward CHOKE the attack pushes through: smoking it denies the forward defender's hold
  // angle (the team pushes the smoke; the holder can't pre-aim), then the deeper angle.
  "a-site": ["a-main", "a-rafters", "a-wine"],
  "b-site": ["b-main", "b-boathouse"],
  "mid-courtyard": ["mid-top"],
};
/** Entry choke each defender anchor watches (pre-aim direction); others fall back to the engine default. */
const DEFENSE_AIM: Readonly<Record<string, string>> = {
  "a-site": "a-main",
  "b-site": "b-main",
  "mid-courtyard": "mid-top",
};

/** Full defuse duration (game-rules SPIKE_RULES.defuseDurationMs; round-simulator default). */
const DEFUSE_DURATION_MS = 7000;
/** Where defenders fall back to when they give up a post-plant retake. */
const SAVE_FALLBACK_ZONE = "defender-spawn";
/** The attack's own ground: where it rotates through between sites and falls back to. */
const ATTACK_FALLBACK_ZONE = "attacker-spawn";
/**
 * Pre-match tunables of the decision formulas. Every field has a calibrated default
 * (DEFAULT_POLICY_TUNING); a match may override any subset (MatchConfig.tuning).
 */
export interface PolicyTuning extends IglTuning {
  /** Throw hazard λ₀: neutral-profile throws per second of holding a post-plant posture. */
  readonly throwRatePerSec: number;
  /** Throw hazard β: profile sensitivity (each +0.1 of z multiplies the rate by e^(β/10)). */
  readonly throwProfileBeta: number;
  /** Lanchester κ: fighting-strength multiplier of the side holding the ground (the planted spike; before the plant, the sites). */
  readonly postPlantHolderEdge: number;
  /** The defense plays the retake only when its Lanchester win chance is at least this; below it, it saves. */
  readonly retakeMinWinChance: number;
  /**
   * The attack plays the round out before the plant only when its Lanchester win chance is at
   * least this; below it, it saves. Default 0.09 (κ = 1: 1v3 0.10 plays, 2v5 0.14 plays, 1v4 0.06
   * saves) — lower than the defense's retake threshold, calibrated so that rounds run out the
   * clock as often as in real play (docs/STAT_OUTCOME_MATRIX.md §3.6).
   */
  readonly attackSaveMinWinChance: number;
  /** Odds a hero-play lone defender (aggression ≥ 0.75) still accepts. */
  readonly heroMinWinChance: number;
  /**
   * The cheapest weapon (credits) an attack gives a lost round up to keep. Default 1900 — the
   * smallest loss bonus: a gun the next round's loss bonus buys back is not worth saving.
   */
  readonly saveMinWeaponValue: number;
  /**
   * anchoring → hold persistence (attrHooks; read only when a profile carries `anchoring`): the throw
   * hazard's z loses anchorHoldWeight · (anchoring − 0.6). Default ANCHOR_HOLD_WEIGHT.
   */
  readonly anchorHoldWeight?: number;
  /**
   * lurking → lurker designation (attrHooks; read only when profiles carry `lurking`): the lurker is
   * the lowest of aggression − lurkSelectWeight · (lurking − 0.6). Default LURK_SELECT_WEIGHT.
   */
  readonly lurkSelectWeight?: number;
  /**
   * Hit timing (docs/STAT_OUTCOME_MATRIX.md §10 Flow). An execute call stages, then HOLDS the staging
   * zones until its hit clock instead of going the moment everyone is staged: hold = H·E, E ~ Exp(1)
   * drawn once per round, H = hitHoldMeanMs · e^(−hitAggressionGain·(Ā − 0.5)), Ā = mean aggression
   * of the living attackers (eco rounds: H = 0, speed is the eco's weapon). The hold breaks early on
   * a player advantage, on losing a player, or on the clock. 0 = off (go when staged — the old path).
   */
  readonly hitHoldMeanMs?: number;
  /** Hit timing: aggression sensitivity of the hold and of the slow-play commit hazard. Default HIT_AGGRESSION_GAIN. */
  readonly hitAggressionGain?: number;
  /**
   * Slow-play call hazard (per second): an undecided default / mid play names its site with rate
   * h = slowCommitHazardPerSec · e^(hitAggressionGain·(Ā − 0.5)) once the round is
   * slowCommitMinElapsedMs old — the IGL calls when the read is good enough, not at one clock.
   * The commit clock (slowCommitClockMs) stays the latest call. 0 = off.
   */
  readonly slowCommitHazardPerSec?: number;
  /** Slow-play call hazard: round age (ms since the barriers) before it runs. Default SLOW_COMMIT_MIN_ELAPSED_MS. */
  readonly slowCommitMinElapsedMs?: number;
  /**
   * Giving the site (docs/STAT_OUTCOME_MATRIX.md §10.3). Before the plant, the defenders on a site
   * that the attack is hitting weigh holding it with the same Lanchester square law as the retake:
   *     P_hold = d² / (d² + a²/κ)     d = defenders on the site's side, a = attackers SEEN
   *                                   there (sightings, not footsteps), κ = postPlantHolderEdge
   * and below siteGiveMinWinChance (with a ≥ 2) they fall back off the site toward spawn to play the
   * retake together — a hero (aggression ≥ 0.75) stays while P_hold ≥ heroMinWinChance. Sticky for
   * the round. 0 = off (every site is held to the last man — the old path).
   */
  readonly siteGiveMinWinChance?: number;
}

/** Hit timing defaults (design values; off unless hitHoldMeanMs / slowCommitHazardPerSec > 0). */
export const HIT_AGGRESSION_GAIN = 2;
export const SLOW_COMMIT_MIN_ELAPSED_MS = 25_000;
/** Round length (game-rules ROUND_RULES.roundLengthMs): converts the clock to round age. */
const ROUND_LENGTH_MS = 100_000;

/** Default anchoring weight in the throw hazard (same scale as discipline: 1 = one discipline point). */
export const ANCHOR_HOLD_WEIGHT = 1;

/** Defaults behind the 160-match Ascent validation (seeds 1..160); see docs/STAT_OUTCOME_MATRIX.md §6. */
export const DEFAULT_POLICY_TUNING: PolicyTuning = {
  throwRatePerSec: 0.006,
  throwProfileBeta: 3,
  postPlantHolderEdge: 1,
  retakeMinWinChance: 0.15,
  // Flow recalibration (2026-12-22, docs/handoff/vct-flow.md §4): the attack stages its executes
  // (hitHoldMeanMs) and names its slow-play site on a decision hazard (slowCommitHazardPerSec) so the
  // round does not resolve in one fast 20 s execute, and it saves a clearly-lost man-disadvantage
  // (attackSaveMinWinChance 0.09 → 0.15, symmetric with retakeMinWinChance) so lost rounds run the
  // clock out as a defense time-expired win instead of feeding into an elimination. Together these
  // bring elimination from the 0.75–0.77 ceiling down to VCT's ~0.71 (seeds 1–640) while plant rate,
  // detonation and attack-win all move toward VCT. Off (pre-recal) = hitHoldMeanMs/hazard 0 + save 0.09.
  hitHoldMeanMs: 15_000,
  slowCommitHazardPerSec: 0.03,
  attackSaveMinWinChance: 0.15,
  heroMinWinChance: 0.08,
  saveMinWeaponValue: 1900,
  // IGL utility (igl-utility.ts; read only when the team's strategy inputs are set — MatchConfig.iglUtility)
  ...DEFAULT_IGL_TUNING,
};

/** Aggression at/above which a lone defender plays for the hero clutch. */
const HERO_AGGRESSION = 0.75;
/** Slack kept on top of travel + defuse when the retake waits for the group to stage. */
const RETAKE_TIME_MARGIN_MS = 3000;
/**
 * Most retake-supporting casts a round may spend (retake-utility.ts). A real retake sets up with a
 * flash and a recon and maybe one screen — not a utility dump — so the per-round total is capped and
 * each decision tick issues at most two, after the defuser and one keep-swinging man are kept clear.
 */
const RETAKE_UTIL_CAP = 4;
const RETAKE_UTIL_PER_TICK = 2;
/**
 * Map-aware retake (DecisionPolicyOptions.mapAwareRetake): the defence's holder edge κ in the
 * save↔retake decision scales with the planted site's retake openness o (0 = a covered plant the
 * retake cannot see, 1 = a wide-open front): κ_eff = κ · (1 + MAP_AWARE_RETAKE_KAPPA_GAIN · (o_ref −
 * o)), clamped. STRENGTHEN-OPEN-ONLY form (the measured ship form — docs/handoff/map-aware-retake.md
 * §3): the clamp max is 1, so a covered plant (o ≤ o_ref) keeps the base edge and the decision is
 * byte-identical; only an OPEN site (o > o_ref) lowers the edge → the defence plays more of those
 * retakes on more even terms. (Raising the edge on covered plants — making the defence give up more
 * marginal retakes — was measured to worsen the big maps' detonation for no Ascent gain and was
 * dropped.) One global function of a measured geometric quantity; o_ref is where κ is unchanged. Not
 * fitted to a per-map result; not keyed to a map name.
 */
const MAP_AWARE_RETAKE_OPENNESS_REF = 0.33;
const MAP_AWARE_RETAKE_KAPPA_GAIN = 1.4;
/** κ_eff clamp: an open plant down to this fraction of the base edge; covered plants stay at 1 (no-op). */
const MAP_AWARE_RETAKE_KAPPA_MIN = 0.7;
const MAP_AWARE_RETAKE_KAPPA_MAX = 1.0;
/** Plant duration (game-rules SPIKE_RULES.plantDurationMs; round-simulator default). */
const PLANT_DURATION_MS = 4000;
/** Spare clock kept on top of travel + plant before the execute is forced. */
const EXECUTE_TIME_MARGIN_MS = 8000;
/** How much likelier a slow plan commits to the side it already holds, all else equal. */
const SLOW_SIDE_PREFERENCE = 2;
/** Latest round clock (ms remaining) at which a slow plan must have picked its site (earlier when the map needs it: slowCommitClockMs). */
const SLOW_COMMIT_CLOCK_MS = 40_000;

/** Distinct zones, first occurrence kept (order-preserving). */
function dedupeZones(zones: readonly ZoneId[]): ZoneId[] {
  const seen = new Set<string>();
  const out: ZoneId[] = [];
  for (const z of zones) { const k = String(z); if (!seen.has(k)) { seen.add(k); out.push(z); } }
  return out;
}

/** Site letter of a zone: from its metadata, else from the callout id ("a-site" → A). */
function siteLetter(spatial: SpatialQuery, z: ZoneId): string | null {
  const id = String(z);
  return spatial.getZoneMeta(z)?.site ?? (id.startsWith("a-") ? "A" : id.startsWith("b-") ? "B" : id.startsWith("c-") ? "C" : null);
}

/** A fake shows presence on the other site for this long before the team turns to the real objective. */
const FEINT_SHOW_MS = 18_000;
/** After a mid-round call change, the new call is held at least this long before another swing. */
const PLAN_COMMIT_MS = 5000;
/** An enemy seen in mid counts as standing there for this long after it was last seen. */
const MID_SEEN_MS = 3000;
/** ATTACK: mid believed held for this long → the slow play commits (hit before the defence adjusts). */
const MID_COMMIT_AFTER_MS = 5000;
/** DEFENCE: with this many or fewer alive before the plant, the mid player falls back to a site. */
const MID_SHORT_HANDED = 3;

/** A read-only summary of a round's plan: the opening call, where it ended, and each revision. */
export interface PlanSummary {
  readonly opening: TeamStrategy;
  readonly strategy: TeamStrategy;
  readonly objective: string | null;
  readonly feint: string | null;
  readonly revisions: ReadonlyArray<{ readonly atMs: number; readonly from: string; readonly to: string; readonly reason: string }>;
  /** ATTACK fakes: how many players made the show (0 when the plan was not a fake). */
  readonly showers?: number;
  /** DEFENSE: the site where the attack's presence first showed (≥ 2 bodies heard or seen), if any. */
  readonly shownSite?: string | null;
  /** DEFENSE: every change of the pre-plant rotation — how many players were sent to which site. */
  readonly rotations?: ReadonlyArray<{ readonly atMs: number; readonly site: string | null; readonly count: number }>;
  /** ATTACK: the post-plant plan it played (planted rounds). */
  readonly postPlant?: PostPlantDecision;
  /** DEFENSE: the retake plan it played (planted rounds). */
  readonly retake?: RetakeDecision;
  /** What the team did about mid and how it believed mid stood (null: no mid on the map, or mid control off). */
  readonly mid?: MidDecision | null;
  /** IGL utility (MatchConfig.iglUtility): the opening call's candidates, their utilities and why. */
  readonly choice?: StrategyChoice;
}

/** A team's mid play for one round: the call, the players sent, and its own running estimate of control. */
interface MidRound {
  readonly call: MidCall;
  party: string[];
  /** The team's estimate of mid control, −1 defence .. +1 attack (mid-control.ts), from its own view only. */
  c: number;
  heldAtMs: number | null;
  lostAtMs: number | null;
  /** The party has given the fight up (lost it, or the team is short-handed). */
  abandoned: boolean;
  prevAlive: Set<string>;
  prevEnemyAlive: number | null;
  /** Round clock at which an enemy was last sensed in mid (Infinity = never). */
  enemyAtClockMs: number;
  /** Own utility in mid counts until the round clock falls to this. */
  utilityUntilClockMs: number;
  lastClockMs: number;
  split: boolean;
  fake: boolean;
  rotatedAround: boolean;
}

/** The team's standing plan for one round (mutable: revised in place as information arrives). */
interface StandingPlan {
  readonly contextId: string;
  readonly side: string;
  readonly opening: TeamStrategy;
  strategy: TeamStrategy;
  /** ATTACK: the site the plan is trying to plant on (zone id), or null when no site is reachable. */
  objective: ZoneId | null;
  /** ATTACK fakes: the site to show presence on first, and the round clock (ms remaining) until which to show it. */
  feint: { site: ZoneId; untilClockMs: number } | null;
  /** ATTACK: the execute has been called (everyone staged, or the clock forced it). Sticky. */
  executeGo: boolean;
  /** ATTACK: a slow (default) plan has not picked its site yet — the team holds lanes and burns clock. */
  uncommitted: boolean;
  /** ATTACK slow play: the site whose approach the team holds while undecided. */
  slowSide: ZoneId | null;
  /** ATTACK: the round was called lost before the plant — the survivors save; the call it replaced. */
  savedFrom: TeamStrategy | null;
  /** DEFENSE: players who have left their angle to chase a beaten attack's exit kills (sticky). */
  readonly chasers: Set<string>;
  /** ATTACK fakes: the few players who make the noise (chosen when the show starts). */
  showers: string[] | null;
  /** ATTACK fakes: which way each shower is currently running on its patrol. */
  readonly patrolLeg: Map<string, "out" | "back">;
  /** DEFENSE: runners heard per site (round clock, count) — the recent-noise window. */
  heard: Array<{ atMs: number; site: string; count: number }>;
  /** DEFENSE: where each defender stood when the round began (its post). */
  readonly home: Map<string, ZoneId>;
  /** DEFENSE: the current pre-plant rotation and when it last changed. */
  rotation: { site: string | null; ids: string[]; changedAtMs: number };
  /** DEFENSE: every change of the rotation, for the round record. */
  readonly rotations: Array<{ atMs: number; site: string | null; count: number }>;
  /** DEFENSE: players who have been rotated this round (they go home when stood down). */
  readonly rotated: Set<string>;
  /** DEFENSE: the latest belief about what the attack is doing, and the evidence it rests on. */
  belief: HitBelief | null;
  evidence: Record<string, SiteEvidence>;
  /** DEFENSE: first site where two or more bodies showed. */
  shownSite: string | null;
  /** Mid play of the round (null: no mid on the map, or mid control off). */
  mid: MidRound | null;
  /** IGL utility: the team that played the plan, its opening choice and what its players saw of the opponent. */
  teamId?: string;
  choice?: StrategyChoice | null;
  scout?: RoundScout | null;
  decidedAtMs: number;
  lastSeenClockMs: number;
  /** Hit timing (tuning.hitHoldMeanMs / slowCommitHazardPerSec): see paceHit. Absent when off. */
  hit?: { holdMs: number | null; atClockMs: number | null; aliveAtStage: number; hazardClockMs: number; called: boolean };
  /** DEFENSE (tuning.siteGiveMinWinChance): sites given up this round → the zone the defenders fall back to. */
  given?: Map<string, ZoneId>;
  readonly revisions: Array<{ atMs: number; from: string; to: string; reason: string }>;
}

/** Policy decision cadence (round-simulator decisionIntervalTicks × tickMs). */
const DECISION_STEP_SEC = 0.5;

/**
 * Lanchester's square law win chance for `own` fighters against `enemy` (aimed fire: strength ∝ N²),
 * with `enemyEdge` (κ) multiplying the enemy's strength: own² / (own² + κ · enemy²).
 */
export function lanchesterWinChance(own: number, enemy: number, enemyEdge = 1): number {
  const o = own * own;
  const e = enemyEdge * enemy * enemy;
  return o + e === 0 ? 0 : o / (o + e);
}

/**
 * Chance that a player with this profile throws during one decision step of `dtSec` seconds:
 *     λ = max(minRate, λ₀ · exp(β · z)),   p = 1 − e^(−λ · dtSec)
 * `minRatePerSec` is the player's floor (team / player minimum throw rate) — nobody is below it,
 * however disciplined. With an `anchoring` rating (attrHooks) the anchor term joins z:
 *     z −= anchorHoldWeight · (anchoring − 0.6)     (0 for a league-average anchor)
 */
export function throwChance(
  profile: Pick<PlayerProfile, "aggression" | "discipline" | "decisionMaking" | "anchoring">,
  dtSec: number,
  tuning: Pick<PolicyTuning, "throwRatePerSec" | "throwProfileBeta" | "anchorHoldWeight"> = DEFAULT_POLICY_TUNING,
  minRatePerSec = 0,
): number {
  let z = (profile.aggression - 0.5) - (profile.discipline - 0.5) - (profile.decisionMaking - 0.5);
  if (profile.anchoring !== undefined) z -= (tuning.anchorHoldWeight ?? ANCHOR_HOLD_WEIGHT) * (profile.anchoring - 0.6);
  const rate = Math.max(minRatePerSec, tuning.throwRatePerSec * Math.exp(tuning.throwProfileBeta * z));
  return 1 - Math.exp(-rate * dtSec);
}

export interface TeamRoundTrace {
  readonly contextId: string;
  readonly scenarioRef: string | null;
  readonly teamId: string;
  readonly side: string;
  readonly openingStrategy: string;
  readonly finalStrategy: string;
  readonly reconsidered: boolean;
  readonly reconsiderReason: string;
  /** The standing plan at this decision: the round's opening call, the current call, its history. */
  readonly plan: {
    readonly opening: string;
    readonly strategy: string;
    /** ATTACK: the site the plan is trying to plant on, and the site a fake shows first. */
    readonly objective: string | null;
    readonly feint: string | null;
    /** Round clock (ms remaining) when the current call was made. */
    readonly decidedAtMs: number;
    readonly revisions: ReadonlyArray<{ readonly atMs: number; readonly from: string; readonly to: string; readonly reason: string }>;
  };
  /** What the call rested on: this round's observations and the cross-round read of the opponent. */
  readonly evidence: {
    readonly seenEnemies: number;
    readonly heardCues: ReadonlyArray<{ readonly kind: string; readonly confidence: number }>;
    readonly siteBias: { readonly A: number; readonly B: number };
    readonly opponentRead: OpponentRead | null;
    /** DEFENSE pre-plant: the belief about what the attack is doing (hit-belief.ts), when computed. */
    readonly hitBelief?: HitBelief | null;
    /** The team's own estimate of mid control at this decision (mid-control.ts), when tracked. */
    readonly midControl?: MidControlState | null;
    /** Information layer: who held the call, and how many calls were current when it was made. */
    readonly igl?: string;
    readonly reportsHeard?: number;
  };
  readonly roles: readonly RoleAssignment[];
  readonly players: ReadonlyArray<{
    readonly playerId: string;
    readonly role: string;
    readonly chosenActionId: string;
    readonly considered: ReadonlyArray<{ readonly id: string; readonly weight: number }>;
    readonly reason: string;
  }>;
  readonly generation: {
    readonly feasibleCount: number;
    readonly excludedCount: number;
    readonly selected: string | null;
  };
  readonly decision: PolicyDecision;
}

/** [manager] The side a strategy belongs to (a defense call cannot open an attack round and vice versa). */
const DEFENSE_STRATEGIES: ReadonlySet<TeamStrategy> = new Set<TeamStrategy>(["defaultHold", "aggroPush", "stackA", "stackB", "stackC", "retake"]);
function strategySide(s: TeamStrategy): "attack" | "defense" {
  return DEFENSE_STRATEGIES.has(s) ? "defense" : "attack";
}

/**
 * A coach/IGL order the policy follows for the round(s) it is set. A forced `strategy` overrides
 * the IGL's own selection; `tempo` nudges aggression; `roles` pins the entry/lurker. Set via
 * `setOrder` (persists until changed/cleared). Used by the interactive match session (timeouts).
 */
export interface PolicyOrder {
  readonly strategy?: TeamStrategy;
  readonly tempo?: "slow" | "normal" | "fast";
  readonly roles?: { readonly entry?: string; readonly lurker?: string };
  /** [manager] The forced strategy is also the round's opening call (its objective follows it). Default false. */
  readonly asOpening?: boolean;
}

const EXECUTE_STRATEGY_OF: Readonly<Record<SiteLetter, TeamStrategy>> = { A: "aExecute", B: "bExecute", C: "cExecute" };

/**
 * Turn a utility-intel hypothesis into the IGL's {@link StrategyHint}: boost the strategy the read
 * argues for (execute the thin site, fake the stacked one toward the thin one, or split on a mid
 * read), scaled by how confident the read is, and lower the mid-round swing bar by that confidence.
 */
function strategyHintFrom(h: UtilityIntelHypothesis): StrategyHint {
  const boosts: Partial<Record<TeamStrategy, number>> = {};
  const BOOST = 1 + 2 * h.confidence; // up to 3× at full confidence
  const asSite = (r: UtilityIntelHypothesis["targetRegion"]): SiteLetter | undefined =>
    r === "A" || r === "B" || r === "C" ? r : undefined;
  const thin = asSite(h.targetRegion);
  const stacked = asSite(h.stackedRegion);
  switch (h.planHint) {
    case "executeA": boosts.aExecute = BOOST; break;
    case "executeB": boosts.bExecute = BOOST; break;
    case "executeC": boosts.cExecute = BOOST; break;
    case "split": boosts.midControl = BOOST; break;
    case "fakeThenRotate":
      if (stacked === "A" && thin === "B") boosts.fakeAtoB = BOOST;
      else if (stacked === "B" && thin === "A") boosts.fakeBtoA = BOOST;
      else if (thin) boosts[EXECUTE_STRATEGY_OF[thin]] = BOOST;
      break;
    default: break; // defaultLateExecute / midControl-on-defence: no boost, let the base call stand
  }
  return {
    boosts,
    ...(thin ? { thinSite: thin } : {}),
    ...(stacked ? { stackedSite: stacked } : {}),
    swingBias: Number((h.confidence).toFixed(3)),
    confidence: h.confidence,
  };
}

export class TeamDecisionPolicy implements DecisionPolicy {
  private order: PolicyOrder | null = null;
  private profiles: ReadonlyMap<string, PlayerProfile> | undefined;
  /** Per player (sim id): would saving their gear change their next buy? (match economy; see setSaveWorth). */
  private saveWorth: ReadonlyMap<string, boolean> | undefined;
  private tuning: PolicyTuning = DEFAULT_POLICY_TUNING;
  /** What this team has learned about the opponent in earlier rounds (null = no memory). */
  private opponentRead: OpponentRead | undefined;
  /** IGL utility inputs of the team playing this side (null: the legacy weighted call — MatchConfig.iglUtility off). */
  private strategyInputs: StrategyInputs | null = null;
  /** IGL utility: each team's memory of the opponent's style and its own calls (keyed by team id; this side only). */
  private readonly styleMemory = new Map<string, StyleMemory>();
  /** ATTACK comp utility → plan weights (compTactics; see setUtilityWeights). undefined = no tilt. */
  private utilityWeights: { readonly mid: number; readonly fake: number } | undefined;
  /** The standing plan for the round in progress. */
  private plan: StandingPlan | null = null;
  /** The most recent utility-intel hypothesis this side formed (for the trace / desktop panel). */
  private lastHypo: UtilityIntelHypothesis | null = null;
  /** The team's pre-match mid plan for this side (see setMidPlan). */
  private midPlan: ResolvedMidSidePlan | null = null;
  private throwFloors: ReadonlyMap<string, number> | undefined;
  /** Post-plant: the defense has called the retake "go" this round (sticky until the next plant). */
  private retakeCommitted = false;
  /** Post-plant: retake-supporting casts issued this round (capped, see commitDefuser / retake-utility.ts). */
  private retakeUtilSpent = 0;
  /** Post-plant: the defense has called the save this round (sticky; see commitDefuser). */
  private saveCommitted = false;
  /** Post-plant: players who have thrown (broken their hold to dry-peek) this round. */
  private readonly throwers = new Set<string>();
  /** Post-plant: the staging zone of each defender's retake approach (assigned once per plant). */
  private readonly retakeStages = new Map<string, ZoneId>();
  /** Post-plant ATTACK: guns that have left the spike to hunt the hidden saver this round (sticky). */
  private readonly saverHunters = new Set<string>();
  /** Candidate saver hides per plant zone (zones that watch the spike on the defenders' side), cached. */
  private readonly saverZoneCache = new Map<string, readonly ZoneId[]>();
  /** Zones with a direct edge onto a zone (its entries), cached per zone. */
  private readonly entryCache = new Map<string, readonly ZoneId[]>();
  /** Attack routes by "from>to" (the map graph is static), see planRoute. */
  private readonly routeCache = new Map<string, { route: readonly ZoneId[]; waypoint: ZoneId }>();
  /** Zones the defense watches from its sites (see siteWatched). */
  private watchedCache: ReadonlySet<string> | null = null;
  /** Per-player knowledge → comms → IGL fusion (null when the option is off). */
  private readonly info: InformationLayer | null;
  private infoProfiles: ReadonlyMap<string, InfoProfile> | undefined;
  /** Roles of the last decision (the trust prior reads them). */
  private lastRoles = new Map<string, string>();
  constructor(
    private readonly spatial: SpatialQuery,
    private readonly options: TeamPolicyOptions = {},
  ) {
    this.profiles = options.profiles;
    const zonePosition = options.zonePosition;
    this.info = options.information !== true ? null : new InformationLayer(spatial, {
      ...(zonePosition ? { zoneCentre: (z: string) => zonePosition(z) } : {}),
      ...(options.informationDraw ? { draw: options.informationDraw } : {}),
    });
  }

  /**
   * Per-player information attributes (communication, awareness, composure, call quality), keyed by
   * this round's sim ids, and the match's call track-record ledger (shared by both side policies).
   */
  setInfoProfiles(profiles: ReadonlyMap<string, InfoProfile> | null, ledger?: CommsLedger): void {
    this.infoProfiles = profiles ?? undefined;
    if (ledger) this.info?.setLedger(ledger);
  }

  /** The round's information trace: each player's knowledge, every call, minimap spots, trust. */
  informationTrace(): InformationTrace | null {
    return this.info ? this.info.trace() : null;
  }

  /**
   * The view the team decides on: the pooled observation/belief replaced by the IGL's fused picture.
   * Without per-player observations (a scenario-built view) there is nothing to fuse and the view
   * is used as it is.
   */
  private informed(view: PolicyView): { view: PolicyView; iglId: string | null } {
    if (!this.info || !view.perPlayerObservation || Object.keys(view.perPlayerObservation).length === 0) return { view, iglId: null };
    const out = this.info.step({ view, ...(this.infoProfiles ? { profiles: this.infoProfiles } : {}), roles: this.lastRoles });
    return { view: { ...view, observation: out.observation, belief: out.belief }, iglId: out.iglId };
  }

  /** Set (or clear) the active coach order. Persists across decisions until changed. */
  setOrder(order: PolicyOrder | null): void {
    this.order = order;
  }

  /**
   * Replace the player profiles (tendencies) for upcoming decisions. Sim player ids are side-named
   * (atk1.. / def1..), so the match runner re-binds the real roster's profiles each round.
   */
  setProfiles(profiles: ReadonlyMap<string, PlayerProfile> | null): void {
    this.profiles = profiles ?? undefined;
  }

  /**
   * The match economy's answer, per player (sim id), to "is this player's gear worth a save?": true
   * when their own credits next round could NOT buy it back, false when they could. Set each round by
   * the match runner from per-player credits; a player missing from the map (or no map) falls back on
   * the weapon-price rule (tuning.saveMinWeaponValue).
   */
  setSaveWorth(worth: ReadonlyMap<string, boolean> | null): void {
    this.saveWorth = worth ?? undefined;
  }

  /**
   * The team's cross-round read of the opponent (opponent-model.ts), used as the prior behind the
   * round's opening call. null/omitted → the team plays every round as if it were the first.
   */
  /**
   * The attacking team's comp utility → plan weights for the coming round (match-runner
   * comp-tactics.ts attackPlanWeights). Set per round on the attack policy when compTactics is on;
   * null clears it (the default, no tilt). Only the attack full-buy plan reads it.
   */
  setUtilityWeights(weights: { readonly mid: number; readonly fake: number } | null): void {
    this.utilityWeights = weights ?? undefined;
  }
  setOpponentRead(read: OpponentRead | null): void {
    this.opponentRead = read ?? undefined;
  }

  /**
   * IGL utility (igl-utility.ts, MatchConfig.iglUtility): the inputs of the team playing this side
   * this round — manager tactical, playbook, map mastery. Non-null turns the utility-based opening
   * call on for that team; null (the default) keeps the legacy weighted draw, byte-identical.
   */
  setStrategyInputs(inputs: StrategyInputs | null): void {
    this.strategyInputs = inputs;
  }

  private memoryOf(teamId: string): StyleMemory {
    let m = this.styleMemory.get(teamId);
    if (!m) { m = new StyleMemory(); this.styleMemory.set(teamId, m); }
    return m;
  }

  /** The IGL: the teammate with the best call quality (the information layer's caller rule), and its read attributes. */
  private iglRead(view: PolicyView): { playerId: string | null; decisionMaking: number; callQuality: number; awareness: number } {
    const mates = view.teammates.filter((p) => p.alive);
    const dm = (p: (typeof mates)[number]) => profileFor(p.id, this.profiles).decisionMaking;
    const cq = (p: (typeof mates)[number]) => this.infoProfiles?.get(String(p.id))?.callQuality ?? dm(p);
    const igl = mates.slice().sort((a, b) => cq(b) - cq(a) || (String(a.id) < String(b.id) ? -1 : 1))[0];
    if (!igl) return { playerId: null, decisionMaking: 0.5, callQuality: 0.5, awareness: 0.5 };
    return { playerId: String(igl.id), decisionMaking: dm(igl), callQuality: cq(igl), awareness: this.infoProfiles?.get(String(igl.id))?.awareness ?? 0.5 };
  }

  /**
   * Multiplicative nudges on the utility call (ln added to U): the utility-intel hint and, on attack,
   * the compTactics map site preference (per planted site) and comp utility budget (mid / fakes) —
   * the same factors the legacy call multiplies its weights by. None set → every factor 1.
   */
  private openingBoosts(view: PolicyView, hint?: Partial<Record<TeamStrategy, number>>): Partial<Record<TeamStrategy, number>> {
    const out: Partial<Record<TeamStrategy, number>> = { ...(hint ?? {}) };
    if (view.side !== "attack") return out;
    const site = this.options.tactics?.siteBias as Readonly<Partial<Record<string, number>>> | undefined;
    const uw = this.utilityWeights;
    const mul = (s: TeamStrategy, f: number | undefined) => { if (f !== undefined && f !== 1) out[s] = (out[s] ?? 1) * f; };
    mul("aExecute", site?.A); mul("bExecute", site?.B); mul("cExecute", site?.C);
    mul("fakeAtoB", site?.B); mul("fakeBtoA", site?.A); // a fake plants on the other site
    mul("midControl", uw?.mid); mul("fakeAtoB", uw?.fake); mul("fakeBtoA", uw?.fake);
    return out;
  }

  /** The utility-based opening call (strategyInputs set). The spike planted → retake, as before. */
  private utilityOpening(view: PolicyView, rng: RandomSource): { strategy: TeamStrategy; choice: StrategyChoice | null } {
    if (view.side === "defense" && view.spike.phase === "planted") return { strategy: "retake", choice: null };
    const bias = enemySiteBias(view, this.spatial);
    const sites = this.siteLetters().filter((l): l is SiteL => l === "A" || l === "B" || l === "C");
    const hint = this.utilityHint(view);
    const choice = chooseStrategyByUtility({
      view, sites: sites.length > 0 ? sites : ["A", "B"], bias, ...(this.opponentRead ? { read: this.opponentRead } : {}),
      memory: this.memoryOf(String(view.teamId)), igl: this.iglRead(view), inputs: this.strategyInputs ?? {}, tuning: this.tuning,
      eco: isEco(view), partial: isPartialBuy(view),
      ...(this.midEnabled() ? { midWeight: midCallWeight(this.options.tactics?.midArea) } : {}),
      boosts: this.openingBoosts(view, hint?.boosts),
    }, rng);
    return { strategy: choice.chosen, choice };
  }

  /**
   * Bind the plan's call to something executable: the site the attack will actually plant on, and
   * for a fake the site it shows first. Without this the call was only a label — the carrier went
   * to the nearest site whatever the plan said. A call that names a site (A/B execute, fake) fixes
   * the objective; a call that does not (default, mid control) picks one from where the team reads
   * the defense to be thinner — this round's evidence first, the cross-round read behind it.
   */
  private bindObjective(view: PolicyView, plan: StandingPlan, rng: RandomSource): void {
    if (view.side !== "attack") return;
    const sites = new Map<string, ZoneId>();
    for (const z of this.spatial.zonesByType("site")) {
      const letter = siteLetter(this.spatial, z);
      if (letter && this.spatial.isPlantableZone(z) && !sites.has(letter)) sites.set(letter, z);
    }
    const a = sites.get("A") ?? null;
    const b = sites.get("B") ?? null;
    const c = sites.get("C") ?? null;
    const fallback = a ?? b ?? [...sites.values()][0] ?? null;
    const before = plan.objective;
    plan.feint = null;
    switch (plan.strategy) {
      case "aExecute": plan.objective = a ?? fallback; break;
      case "bExecute": plan.objective = b ?? fallback; break;
      case "cExecute": plan.objective = c ?? fallback; break;
      case "fakeAtoB":
        plan.objective = b ?? fallback;
        if (a && b) plan.feint = { site: a, untilClockMs: view.timeRemainingMs - FEINT_SHOW_MS };
        break;
      case "fakeBtoA":
        plan.objective = a ?? fallback;
        if (a && b) plan.feint = { site: b, untilClockMs: view.timeRemainingMs - FEINT_SHOW_MS };
        break;
      default:
        // No site named (default / mid control): play slow. The site is chosen later, on evidence
        // (commitSlowPlan) — keep whatever was already chosen this round.
        if (!plan.objective) plan.uncommitted = a !== null && b !== null;
        if (plan.uncommitted && !plan.slowSide) {
          // the side the slow play leans on: any site with equal chance (two sites: one draw, as before)
          plan.slowSide = c ? [a, b, c][Math.min(2, Math.floor(rng.nextFloat() * 3))]! : rng.nextFloat() < 0.5 ? a : b;
        }
        if (!plan.objective && !plan.uncommitted) plan.objective = fallback;
    }
    if (plan.objective) plan.uncommitted = false;
    if (plan.objective !== before) plan.executeGo = false; // a new target is staged for again
  }

  /** The standing plan of the round in progress / just played (for match records and the debugger). */
  planSummary(): PlanSummary | null {
    const p = this.plan;
    return p ? {
      opening: p.opening, strategy: p.strategy, objective: p.objective, feint: p.feint?.site ?? null, revisions: p.revisions.map((r) => ({ ...r })),
      showers: p.showers?.length ?? 0, shownSite: p.shownSite, rotations: p.rotations.map((r) => ({ ...r })),
      ...(this.postPlant && this.postPlant.contextId === p.contextId ? { postPlant: this.postPlant.decision } : {}),
      ...(this.retake && this.retake.contextId === p.contextId ? { retake: this.retake.decision } : {}),
      ...(p.mid ? { mid: this.midDecision(p) } : {}),
      ...(p.choice ? { choice: p.choice } : {}),
    } : null;
  }

  /**
   * The round's standing plan. A new round (new context id, or the round clock jumping back up)
   * starts a new plan with one opening call; within a round the same plan object is returned.
   */
  /** The most recent utility-intel hypothesis (null when utility-intel is off or none formed yet). */
  utilityHypothesis(): UtilityIntelHypothesis | null {
    return this.lastHypo;
  }

  /**
   * Build the utility-intel hypothesis for this decision and turn it into a {@link StrategyHint}
   * (utility-intel, docs/handoff/utility-intel.md). Returns undefined when the flag is off, so the
   * opening call and swing are byte-identical to the pooled engine. Called when the plan is
   * (re)decided — event-driven, not per tick.
   */
  private utilityHint(view: PolicyView): StrategyHint | undefined {
    if (this.options.utilityIntel !== true) return undefined;
    const priors = this.hypothesisPriors(view.side);
    const h = buildUtilityIntelHypothesis(
      {
        observation: view.observation,
        belief: view.belief,
        side: view.side,
        spikePlanted: view.spike.phase === "planted",
        knownEnemyAlive: view.knownEnemyAliveCount,
        ...(priors ? { priors } : {}),
        roundNumber: view.roundNumber ?? 1,
      },
      this.spatial,
    );
    this.lastHypo = h;
    return strategyHintFrom(h);
  }

  /** Cross-round lean for the hypothesis priors, from the opponent read (null = no memory). */
  private hypothesisPriors(side: PolicyView["side"]): HypothesisPriors | undefined {
    const read = this.opponentRead;
    if (!read) return undefined;
    // On attack we care where the DEFENCE sets up; on defence, where they ATTACK.
    const t = side === "attack" ? read.defenseSite : read.attackSite;
    const c = t.confidence;
    if (c <= 0) return undefined;
    const regionLean: Partial<Record<"A" | "B" | "C" | "mid", number>> = {};
    for (const [k, p] of Object.entries(t.probability)) {
      if (k === "A" || k === "B" || k === "C") regionLean[k] = p * c;
    }
    return { regionLean };
  }

  private currentPlan(view: PolicyView, rng: RandomSource): StandingPlan {
    const p = this.plan;
    const sameRound = p && p.contextId === view.contextId && p.side === view.side && view.timeRemainingMs <= p.lastSeenClockMs;
    if (p && sameRound) {
      p.lastSeenClockMs = view.timeRemainingMs;
      return p;
    }
    // [manager] A coach's forced strategy for this side is the round's opening call, so the plan's
    // objective (the site the attack goes to, the site the defense stacks) follows the order —
    // before, the order only relabelled a plan bound to the IGL's own call. No order → unchanged.
    // Only for orders that ask for it (asOpening) — other orders keep the old relabel-only behaviour.
    const forced = this.order?.asOpening ? this.order.strategy : undefined;
    // IGL utility: the previous round on this side is over — fold what its team's players saw of the opponent.
    if (p?.scout && p.teamId) this.memoryOf(p.teamId).fold(p.scout);
    const isForced = !!forced && strategySide(forced) === view.side;
    const utility = this.strategyInputs !== null && !isForced ? this.utilityOpening(view, rng) : null;
    const opening = isForced ? forced! : utility ? utility.strategy : selectStrategy(view, this.spatial, rng, this.opponentRead, this.siteLetters(), this.midEnabled() ? midCallWeight(this.options.tactics?.midArea) : undefined, this.options.tactics?.siteBias, view.side === "attack" ? this.utilityWeights : undefined, this.utilityHint(view));
    this.plan = {
      contextId: view.contextId, side: view.side, opening, strategy: opening,
      objective: null, feint: null, executeGo: false, uncommitted: false, slowSide: null, savedFrom: null, chasers: new Set<string>(),
      showers: null, patrolLeg: new Map(), heard: [], home: new Map(), rotation: { site: null, ids: [], changedAtMs: view.timeRemainingMs },
      rotations: [], rotated: new Set<string>(), belief: null, evidence: {}, shownSite: null, mid: null,
      decidedAtMs: view.timeRemainingMs, lastSeenClockMs: view.timeRemainingMs, revisions: [],
      ...(this.strategyInputs !== null ? { teamId: String(view.teamId), choice: utility?.choice ?? null, scout: newScout(view.side === "attack" ? "attack" : "defense", view.timeRemainingMs) } : {}),
    };
    this.bindObjective(view, this.plan, rng);
    return this.plan;
  }

  /**
   * Keep, or change, the standing plan on this decision's information. A call is committed for
   * PLAN_COMMIT_MS before it can be swung again (a planted spike always overrides), so one stray
   * cue does not flip the team back and forth, while decisive new information still moves it.
   */
  private revisePlan(view: PolicyView, plan: StandingPlan, rng: RandomSource): { reason: string } {
    if (plan.savedFrom) return { reason: "round called lost — saving" };
    const recon = reconsider(view, this.spatial, plan.strategy, rng, this.siteLetters(), this.utilityHint(view));
    if (!recon.changed) return { reason: recon.reason };
    // An execute that has been called is committed: the enemies now seen on the site are the fight
    // the team came for, not a reason to leave it (and never to walk off a half-taken site).
    if (view.side === "attack" && plan.executeGo) {
      return { reason: `execute on ${plan.objective} is committed — not swinging (${recon.reason})` };
    }
    const heldMs = plan.decidedAtMs - view.timeRemainingMs;
    const urgent = recon.strategy === "retake";
    if (!urgent && plan.revisions.length > 0 && heldMs < PLAN_COMMIT_MS) {
      return { reason: `holding ${plan.strategy} (committed ${heldMs}ms ago) despite: ${recon.reason}` };
    }
    plan.revisions.push({ atMs: view.timeRemainingMs, from: plan.strategy, to: recon.strategy, reason: recon.reason });
    plan.strategy = recon.strategy;
    plan.decidedAtMs = view.timeRemainingMs;
    this.bindObjective(view, plan, rng);
    return { reason: recon.reason };
  }

  // ---- mid control ---------------------------------------------------------------------------

  /**
   * The team's pre-match mid plan for the side this policy plays (MatchConfig.teamInputs.midPlans,
   * resolved for the map). `who.players` must already be sim ids (atk1.. / def1..). null → auto.
   */
  setMidPlan(plan: ResolvedMidSidePlan | null): void {
    this.midPlan = plan;
  }

  /** The team's current estimate of mid control (its own view only) — an input for team belief. */
  midState(): MidControlState | null {
    return this.plan?.mid ? midControlState(this.plan.mid.c) : null;
  }

  private midEnabled(): boolean {
    return this.options.midControl === true && !!this.options.tactics?.midArea;
  }

  private midZones(): ReadonlySet<string> {
    if (!this.midZoneCache) this.midZoneCache = new Set(this.options.tactics?.midArea?.zones ?? []);
    return this.midZoneCache;
  }
  private midZoneCache: ReadonlySet<string> | null = null;

  private midDecision(plan: StandingPlan): MidDecision | null {
    const m = plan.mid;
    if (!m) return null;
    return {
      stance: m.call.stance, by: m.call.by, reason: m.call.reason, party: m.party.slice(), estimate: midControlState(m.c),
      heldAtMs: m.heldAtMs, lostAtMs: m.lostAtMs, split: m.split, fake: m.fake, rotatedAround: m.rotatedAround,
    };
  }

  /** This side's control of mid as the team believes it: +1 = we hold it. 0 when mid is not tracked. */
  private midOwn(plan: StandingPlan): number {
    return plan.mid ? ownControl(plan.mid.c, plan.side === "attack" ? "attack" : "defense") : 0;
  }

  /**
   * Start the round's mid play (once) and update the team's estimate of mid control (every
   * decision). The estimate is fed ONLY what the team knows: its own living players standing in
   * mid, enemies it currently sees there (or saw within MID_SEEN_MS), runners it hears there, its
   * own utility thrown into mid, enemy utility heard there, a teammate who died in mid, and an
   * enemy who died while the team was fighting in mid. Sharpness = ½ + mean decisionMaking.
   */
  private updateMid(view: PolicyView, plan: StandingPlan, rng: RandomSource): void {
    const mid = this.options.tactics?.midArea;
    if (!this.midEnabled() || !mid) return;
    const side = view.side === "attack" ? "attack" : "defense";
    const zones = this.midZones();
    const zoneOf = (v: Vector3) => String(this.spatial.nearestZone({ x: v.x, y: v.y }));
    const alive = view.teammates.filter((p) => p.alive);
    const now = view.timeRemainingMs;
    if (!plan.mid) {
      const resolved: ResolvedMidSidePlan = this.midPlan ?? { stance: "auto", count: "auto", who: "auto", byManager: [] };
      const call = decideMidCall(resolved, mid, { side, eco: isEco(view), partialBuy: isPartialBuy(view), calledMid: plan.opening === "midControl", alive: alive.length });
      let party: string[] = [];
      if (side === "defense") {
        // the defence's mid players are whoever starts in mid (the match runner places them)
        party = alive.filter((p) => zones.has(zoneOf(p.position))).map((p) => String(p.id));
      } else if (call.stance === "contest") {
        const holder = view.spike.holderId ? String(view.spike.holderId) : null;
        const pool = alive.filter((p) => String(p.id) !== holder);
        const roles = assignRoles(view, plan.opening, this.profiles, rng, this.tuning.lurkSelectWeight);
        const roleOf = new Map(roles.map((r) => [String(r.playerId), r.role as string]));
        const byAggression = pool.map((p) => ({ id: String(p.id), a: profileFor(p.id, this.profiles).aggression })).sort((p, q) => q.a - p.a || (p.id < q.id ? -1 : 1)).map((p) => p.id);
        let order: string[];
        const who = resolved.who;
        if (who !== "auto" && "players" in who) order = [...who.players.filter((id) => byAggression.includes(id)), ...byAggression];
        else if (who !== "auto" && "roles" in who) order = [...who.roles.flatMap((r) => byAggression.filter((id) => roleOf.get(id) === r)), ...byAggression];
        // the IGL's pick: the entry takes the fight, the lurker plays mid behind it (a lurk through mid)
        else order = [...byAggression.slice(0, 1), ...byAggression.filter((id) => roleOf.get(id) === "lurker"), ...byAggression];
        party = [...new Set(order)].slice(0, call.count);
      }
      plan.mid = {
        call, party, c: 0, heldAtMs: null, lostAtMs: null, abandoned: false,
        prevAlive: new Set(alive.map((p) => String(p.id))), prevEnemyAlive: view.knownEnemyAliveCount,
        enemyAtClockMs: Infinity, utilityUntilClockMs: Infinity, lastClockMs: now, split: false, fake: false, rotatedAround: false,
      };
    }
    const m = plan.mid;
    const dtMs = Math.max(0, m.lastClockMs - now);
    m.lastClockMs = now;
    const own = alive.filter((p) => zones.has(zoneOf(p.position))).length;
    const seen = new Set<string>();
    for (const e of view.observation.visibleEnemies) {
      if (!e.currentlyVisible && Math.abs(view.observation.timestampMs - e.lastSeenAtMs) > MID_SEEN_MS) continue;
      if (zones.has(zoneOf(e.lastSeenPosition))) seen.add(String(e.playerId));
    }
    let heard = 0;
    let enemyUtility = 0;
    for (const e of view.observation.audibleEvents) {
      if (!zones.has(zoneOf(e.approxPosition))) continue;
      if (e.kind === "footstep" || e.kind === "landing") heard++;
      else if (e.kind === "abilityCast") enemyUtility = 1;
    }
    const enemy = Math.max(seen.size, heard);
    if (enemy > 0) m.enemyAtClockMs = now;
    const ownUtility = m.utilityUntilClockMs !== Infinity && now >= m.utilityUntilClockMs ? 1 : 0;
    // fights: a teammate who died in mid; an enemy who died while we stood in mid against one sensed there
    let lost = 0;
    for (const p of view.teammates) if (!p.alive && m.prevAlive.has(String(p.id)) && zones.has(zoneOf(p.position))) lost++;
    const enemyDrop = m.prevEnemyAlive != null && view.knownEnemyAliveCount != null ? Math.max(0, m.prevEnemyAlive - view.knownEnemyAliveCount) : 0;
    const fighting = (own > 0 || lost > 0) && m.enemyAtClockMs !== Infinity && m.enemyAtClockMs - now <= MID_SEEN_MS;
    const won = fighting ? enemyDrop : 0;
    m.prevAlive = new Set(alive.map((p) => String(p.id)));
    m.prevEnemyAlive = view.knownEnemyAliveCount;
    const sharpness = 0.5 + (alive.length > 0 ? alive.reduce((sum, p) => sum + profileFor(p.id, this.profiles).decisionMaking, 0) / alive.length : 0.5);
    const atk = side === "attack";
    m.c = stepMidControl(m.c, {
      attack: atk ? own : enemy, defense: atk ? enemy : own,
      attackUtility: atk ? ownUtility : enemyUtility, defenseUtility: atk ? enemyUtility : ownUtility,
      killsByAttack: atk ? won : lost, killsByDefense: atk ? lost : won,
    }, dtMs, sharpness);
    const mine = ownControl(m.c, side);
    const theta = DEFAULT_MID_CONTROL_TUNING.holdThreshold;
    if (mine >= theta && m.heldAtMs === null) m.heldAtMs = now;
    if (mine <= -theta && m.lostAtMs === null) m.lostAtMs = now;

    // ATTACK: the party gives the fight up when it is lost, or when the team is a player down
    // with no site named yet (a short-handed team does not split itself).
    const prePlant = view.spike.phase === "carried" || view.spike.phase === "dropped";
    if (atk && prePlant && !m.abandoned && m.party.length > 0) {
      const partyAlive = m.party.filter((id) => alive.some((p) => String(p.id) === id));
      const down = view.knownEnemyAliveCount != null && alive.length < view.knownEnemyAliveCount;
      const why = partyAlive.length === 0 ? "the mid party is dead" : mine <= -theta ? "mid is lost" : down && plan.uncommitted ? `a player down ${alive.length}v${view.knownEnemyAliveCount}` : null;
      if (why) {
        m.abandoned = true;
        plan.revisions.push({ atMs: now, from: "mid: contest", to: "mid: give up", reason: `${why} — the team regroups and plays without mid` });
      }
    }
  }

  /** Whether a player is in the attack's mid party and the party is still playing mid. */
  private inMidParty(plan: StandingPlan, id: string): boolean {
    const m = plan.mid;
    return !!m && m.call.stance === "contest" && !m.abandoned && m.party.includes(id);
  }

  /** ATTACK: where the mid party stands to take mid (where the two sides meet) and what it watches there. */
  private midTake(): { zone: ZoneId; aim: ZoneId } | null {
    const mid = this.options.tactics?.midArea;
    if (!mid) return null;
    const zone = mid.contest as ZoneId;
    const toward = this.spatial.findPath(zone, mid.defenseEntry as ZoneId, "run")?.path[1] ?? (this.options.tactics?.aim[mid.contest] as ZoneId | undefined) ?? (mid.defenseEntry as ZoneId);
    return { zone, aim: toward === zone ? (mid.defenseEntry as ZoneId) : toward };
  }

  /**
   * ATTACK: the mid party's own way onto a site — to the mid zone the site's link leaves from,
   * then down the link (MidArea.siteLinks: past the site's main entry). null when mid opens no
   * second lane onto that site; the party then comes in with the team.
   */
  private midRoute(from: ZoneId, site: ZoneId): ZoneId[] | null {
    const mid = this.options.tactics?.midArea;
    const letter = siteLetter(this.spatial, site);
    const link = mid && letter ? mid.siteLinks[letter] : null;
    if (!link) return null;
    const at = link.path.indexOf(String(from));
    if (at >= 0) return link.path.slice(at) as ZoneId[];
    const head = this.spatial.findPath(from, link.from as ZoneId, "run")?.path;
    return head ? [...head, ...(link.path.slice(1) as ZoneId[])] : null;
  }

  /** Where a mid-party player waits before the hit: the last zone of its mid route the site cannot see. */
  private midStage(from: ZoneId, site: ZoneId): ZoneId | null {
    const route = this.midRoute(from, site);
    if (!route) return null;
    for (let i = route.length - 2; i >= 0; i--) if (!this.spatial.hasLineOfSight(route[i]!, site)) return route[i]!;
    return from;
  }

  /**
   * Ground a defender changing position goes round: the attack's own ground (MapTactics
   * .attackerGround), plus mid when the team believes the attack holds it, minus mid when the
   * team believes it holds mid itself. Losing mid is what makes a rotation long.
   */
  private enemyGround(plan: StandingPlan): Set<string> {
    const ground = new Set(this.options.tactics?.attackerGround ?? []);
    const m = plan.mid;
    if (!m) return ground;
    const mine = ownControl(m.c, "defense");
    const theta = DEFAULT_MID_CONTROL_TUNING.holdThreshold;
    if (mine <= -theta) for (const z of this.midZones()) ground.add(z);
    else if (mine >= theta) for (const z of this.midZones()) ground.delete(z);
    return ground;
  }

  /**
   * DEFENCE before the plant, the mid players:
   *   short-handed  with MID_SHORT_HANDED or fewer alive, a mid player with nobody in sight falls
   *                 back to the site with the fewest defenders (its new post) — mid is given up
   *   contest       (a manager's stance) while the team believes it holds mid, the most aggressive
   *                 mid player steps up to where the two sides meet and watches the attack's way in
   */
  private commitDefenseMid(view: PolicyView, plan: StandingPlan, commands: readonly ActionCommand[]): ActionCommand[] {
    const m = plan.mid;
    const mid = this.options.tactics?.midArea;
    const phase = view.spike.phase;
    if (view.side !== "defense" || !m || !mid || (phase !== "carried" && phase !== "dropped") || m.party.length === 0) return commands.slice();
    const alive = view.teammates.filter((p) => p.alive);
    const zoneOf = (p: PolicyView["teammates"][number]) => this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
    const contact = view.observation.visibleEnemies.some((e) => e.currentlyVisible);
    const zones = this.midZones();
    const sites = this.plantableSites();
    if (!m.abandoned && alive.length <= MID_SHORT_HANDED && !contact) {
      m.abandoned = true;
      plan.revisions.push({ atMs: view.timeRemainingMs, from: "mid: hold", to: "mid: give up", reason: `${alive.length} alive — the mid player falls back to a site` });
      for (const id of m.party) {
        const p = alive.find((t) => String(t.id) === id);
        if (!p || plan.rotated.has(id)) continue;
        const count = (z: ZoneId) => alive.filter((t) => String(t.id) !== id && zoneOf(t) === z).length;
        const post = [...sites].sort((a, b) => count(a) - count(b) || this.legMs(zoneOf(p), a) - this.legMs(zoneOf(p), b))[0];
        if (post) plan.home.set(id, post);
      }
    }
    const theta = DEFAULT_MID_CONTROL_TUNING.holdThreshold;
    const pusher = m.call.stance === "contest" && !m.abandoned && ownControl(m.c, "defense") >= theta
      ? m.party.map((id) => ({ id, a: profileFor(id as PolicyView["teammates"][number]["id"], this.profiles).aggression })).sort((p, q) => q.a - p.a || (p.id < q.id ? -1 : 1))[0]?.id ?? null
      : null;
    return commands.map((c) => {
      const id = String(c.playerId);
      if (!m.party.includes(id) || c.kind === "useAbility" || plan.rotation.ids.includes(id)) return c;
      const p = alive.find((t) => String(t.id) === id);
      if (!p) return c;
      const pz = zoneOf(p);
      if (m.abandoned) {
        const home = plan.home.get(id);
        if (!home || home === pz || zones.has(String(home))) return c;
        const aim = this.aimOf(home);
        return { playerId: p.id, kind: "move", targetZone: home, ...(aim ? { aimZone: aim } : {}), moveMode: this.paceFor(view, p, "quiet", Infinity), executeAtMs: 0, sourceActionId: "mid:fall-back" };
      }
      if (id === pusher && !contact) {
        const target = mid.contest as ZoneId;
        const aim = (this.spatial.findPath(target, mid.attackEntry as ZoneId, "run")?.path[1] ?? (mid.attackEntry as ZoneId)) as ZoneId;
        return pz === target
          ? { playerId: p.id, kind: "hold", aimZone: aim, executeAtMs: 0, sourceActionId: "mid:push-hold" }
          : { playerId: p.id, kind: "move", targetZone: target, aimZone: aim, moveMode: this.paceFor(view, p, "quiet", Infinity), executeAtMs: 0, sourceActionId: "mid:push" };
      }
      return c;
    });
  }

  /** Override any subset of the formula tunables (pre-match option); null restores the defaults. */
  setTuning(tuning: Partial<PolicyTuning> | null): void {
    this.tuning = { ...DEFAULT_POLICY_TUNING, ...(tuning ?? {}) };
  }

  /** Minimum throw rate (per second of holding) per sim player id — the team / player floor. */
  setThrowFloors(floors: ReadonlyMap<string, number> | null): void {
    this.throwFloors = floors ?? undefined;
  }

  /**
   * The manager's post-plant (attack) and retake (defence) plans per site and plant spot
   * (shared-types plant-plans.ts). Null / absent: every choice is the IGL's.
   */
  setSpotPlans(plans: { readonly postPlant?: PostPlantPlans | null; readonly retake?: RetakePlans | null } | null): void {
    this.postPlantPlans = plans?.postPlant ?? null;
    this.retakePlans = plans?.retake ?? null;
  }
  private postPlantPlans: PostPlantPlans | null = null;
  private flankWatcher: { contextId: string; id: string } | null = null;
  private retakePlans: RetakePlans | null = null;
  /** This round's post-plant / retake decision (keyed by the plan's context so a summary never shows last round's). */
  private postPlant: { contextId: string; key: string; plan: Partial<PostPlantPlan>; decision: PostPlantDecision } | null = null;
  private retake: { contextId: string; key: string; plan: Partial<RetakePlan>; decision: RetakeDecision; assigned: Map<string, ZoneId | null> } | null = null;

  /**
   * Ground charges the attack keeps for after the plant (PostPlantPlan.utility, the "*" plan of
   * the site it is going for — the spot is not known yet): "savePostPlant" all of them, "spend"
   * none, otherwise ("auto") the team's last one.
   */
  private groundReserve(view: PolicyView, objective: ZoneId | null): number {
    if (view.side !== "attack") return 0;
    const letter = objective ? this.options.tactics?.sites.find((x) => x.zone === String(objective))?.site ?? siteLetter(this.spatial, objective) : null;
    const u = letter ? planForSpot<PostPlantPlan>(this.postPlantPlans, { site: letter, id: null, kind: "other" })?.utility : undefined;
    return u === "savePostPlant" ? Infinity : u === "spend" ? 0 : 1;
  }

  /** The plant spot a spike position is on (null without the map's spot list). */
  private spotOf(pos: Vector3, plantZone: ZoneId): PlantSpotRef | null {
    const s = this.options.plantSpotAt?.(pos) ?? null;
    if (s) return s;
    const letter = this.options.tactics?.sites.find((x) => x.zone === String(plantZone))?.site ?? siteLetter(this.spatial, plantZone);
    return letter ? { site: letter, id: null, kind: "other" } : null;
  }

  /** The site's tactics entry for a plant zone (the attack's ways in). */
  private siteTacticsOf(plantZone: ZoneId): { mainEntry: string | null; entries: readonly string[] } | null {
    return this.options.tactics?.sites.find((x) => x.zone === String(plantZone)) ?? null;
  }

  /** Pin the ordered entry/lurker roles onto the assignment (if those players are present). */
  private applyRoleOrder(roles: readonly RoleAssignment[]): RoleAssignment[] {
    const r = this.order?.roles;
    if (!r?.entry && !r?.lurker) return roles.slice();
    return roles.map((a) => {
      if (r.entry && String(a.playerId) === r.entry) return { ...a, role: "entry" as const };
      if (r.lurker && String(a.playerId) === r.lurker) return { ...a, role: "lurker" as const };
      return a;
    });
  }

  /**
   * ATTACK execute utility coordination: the policy knows ability ids but not effects, so with an
   * injected effect lookup it fires ENTRY utility (flash/concuss, else a movement dash) only when a
   * non-carrier attacker is within the entry window of the objective site — blinding/closing on the
   * defenders at the moment of entry instead of burning charges at spawn. `targetZone` is set to the
   * site so a future PV-4 target-zone ability model (smokes/flashes at a zone) works without a policy
   * change; the current engine applies flash from the caster's line of sight and ignores targetZone.
   * Smokes are intentionally NOT auto-fired here — they deploy at the caster's position today, so an
   * "off-angle" smoke is not yet expressible (PV-4 target-zone support pending). Only non-carrier
   * attackers are touched; the carrier is handled by commitSpikeCarrier.
   */
  private commitAttackUtil(view: PolicyView, strategy: TeamStrategy, commands: readonly ActionCommand[]): ActionCommand[] {
    const out = commands.slice();
    const lookup = this.options.abilityEffect;
    if (!lookup || view.side !== "attack" || !ATTACK_EXECUTE.has(strategy)) return out;
    const phase = view.spike.phase;
    if (phase !== "carried" && phase !== "dropped") return out;

    const holderId = view.spike.holderId;
    const carrier = holderId ? view.teammates.find((p) => String(p.id) === String(holderId)) : null;
    const carrierZone = carrier ? this.spatial.nearestZone({ x: carrier.position.x, y: carrier.position.y }) : null;
    const site = (carrierZone && this.nearestPlantableSite(carrierZone)) ||
      this.spatial.zonesByType("site").find((z) => this.spatial.isPlantableZone(z)) || null;
    if (!site) return out;

    const replace = (arr: ActionCommand[], p: (typeof view.teammates)[number], cmd: ActionCommand) => {
      const idx = arr.findIndex((c) => String(c.playerId) === String(p.id));
      if (idx >= 0) arr[idx] = cmd;
      else arr.push(cmd);
    };
    const effectOf = (id: string): string | undefined => lookup(String(id));
    // Cast discipline: don't cast with an enemy already in the player's zone (fight, don't cast).
    const enemyInZone = (zone: ZoneId): boolean =>
      view.observation.visibleEnemies.some((e) => this.spatial.nearestZone({ x: e.lastSeenPosition.x, y: e.lastSeenPosition.y }) === zone);
    const smokeTargets = this.smokeTargets(site);

    for (const p of view.teammates) {
      if (!p.alive || (holderId && String(p.id) === String(holderId))) continue;
      const pz = this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
      if (pz === site) continue; // already entered
      const t = this.spatial.shortestTravelTimeMs(pz, site, "run");
      if (t === null) continue;
      if (enemyInZone(pz)) continue; // in a fight — shoot, don't cast

      const slots = [...p.abilities.basic, ...(p.abilities.signature ? [p.abilities.signature] : [])];
      const avail = (fx: (e: string | undefined) => boolean) => slots.find((a) => a.charges > 0 && fx(effectOf(a.abilityId)));

      // Controller smoke ahead of the entry: block a defender sightline zone (not the entry path).
      const smoke = avail((e) => e === "smoke" || e === "wall");
      if (smoke && t <= SMOKE_WINDOW_MS) {
        const target = smokeTargets.find((z) => z !== pz) as ZoneId | undefined;
        if (target) {
          replace(out, p, { playerId: p.id, kind: "useAbility", abilityId: smoke.abilityId, targetZone: target, executeAtMs: 0, sourceActionId: "attack-util:smoke" });
          continue;
        }
      }
      // Entry flash/dash at the site.
      if (t <= ENTRY_WINDOW_MS) {
        const chosen = avail((e) => e === "flash" || e === "concuss") ?? avail((e) => e === "movement");
        if (chosen) {
          replace(out, p, { playerId: p.id, kind: "useAbility", abilityId: chosen.abilityId, targetZone: site, executeAtMs: 0, sourceActionId: "attack-util:entry" });
        }
      }
    }
    return out;
  }

  /**
   * Ensure the spike carrier COMMITS to the objective (fixes the dominant timeExpired failure:
   * the stochastic per-player draw would re-pick peek/hold every 500ms and interrupt an
   * in-progress plant, so the plant never completed). When attacking and pre-plant, the carrier
   * deterministically (a) moves to the nearest plantable site, then (b) plants and keeps
   * planting while on the site. Skipped on a `save` strategy (eco rounds don't suicide-plant).
   * This only overrides the carrier's own command; everyone else's choice is untouched, and no
   * combat parameter is changed — it just stops the carrier abandoning the plant.
   */
  /**
   * ATTACK post-plant contest: after the plant, surviving attackers near the spike hold it
   * (aimZone = plant zone) to watch the defuser instead of wandering off; far attackers keep their
   * drawn command (rotate in / lurk). A holder may throw (see `throws`) and over-peek out of the
   * site toward the retake. The combat engine then resolves the retake fight.
   */
  private commitPostPlantContest(view: PolicyView, commands: readonly ActionCommand[], rng: RandomSource): ActionCommand[] {
    if (!this.options.plantTactics) return this.commitPostPlantContestLegacy(view, commands, rng);
    const out = commands.slice();
    if (view.side !== "attack") return out;
    const phase = view.spike.phase;
    if (phase !== "planted" && phase !== "defusing") return out;
    const pos = view.spike.position;
    if (!pos) return out;
    const plantZone = this.spatial.nearestZone({ x: pos.x, y: pos.y });
    const pp = this.postPlantDecision(view, pos, plantZone);
    // Where a thrower over-peeks to: one zone out of the site, toward the retake.
    const pushOut = this.spatial.findPath(plantZone, SAVE_FALLBACK_ZONE as ZoneId, "run")?.path[1];
    const near = (pz: ZoneId) => pz === plantZone || (this.spatial.shortestTravelTimeMs(pz, plantZone, "run") ?? Infinity) <= 3000
      || (pp.offZone !== null && pz === pp.offZone) || (pp.flank !== null && pz === pp.flank.zone);
    const holders = view.teammates.filter((p) => p.alive && near(this.spatial.nearestZone({ x: p.position.x, y: p.position.y })));
    // The flank watcher (not a guard of the spike): the holder most suited to sit alone on an angle
    // that may never be peeked — argmax decisionMaking · (1 − aggression) (PLANT_POSTPLANT.md P6),
    // ties to the one nearer the flank post. Chosen once per round.
    let flankId: string | null = null;
    if (pp.flank && holders.length >= 2) {
      const fz = pp.flank.zone as ZoneId;
      const known = this.flankWatcher;
      if (known && known.contextId === view.contextId && holders.some((p) => String(p.id) === known.id)) flankId = known.id;
      else {
        const fit = (p: (typeof holders)[number]) => { const pr = profileFor(p.id, this.profiles); return pr.decisionMaking * (1 - pr.aggression); };
        const t = (p: (typeof holders)[number]) => this.legMs(this.spatial.nearestZone({ x: p.position.x, y: p.position.y }), fz);
        flankId = String(holders.reduce((b, p) => (fit(p) > fit(b) || (fit(p) === fit(b) && (t(p) < t(b) || (t(p) === t(b) && String(p.id) < String(b.id)))) ? p : b)).id);
        this.flankWatcher = { contextId: view.contextId, id: flankId };
      }
    }
    const holdZone = pp.retreatedAtMs !== null || pp.hold === "offSpike" ? pp.offZone : pp.hold === "onSpike" ? String(plantZone) : null;
    const held = out.map((c): ActionCommand => {
      if (c.kind === "useAbility" || c.kind === "defuse") return c; // keep util / (n/a on attack)
      const tm = holders.find((p) => String(p.id) === String(c.playerId));
      if (!tm) return c; // far — let them rotate in / lurk
      const pz = this.spatial.nearestZone({ x: tm.position.x, y: tm.position.y });
      if (String(tm.id) === flankId && pp.flank) {
        const fz = pp.flank.zone as ZoneId;
        return pz === fz
          ? { playerId: c.playerId, kind: "hold", aimZone: pp.flank.watches as ZoneId, executeAtMs: 0, sourceActionId: "attack-postplant-flank:hold" }
          : { playerId: c.playerId, kind: "move", targetZone: fz, aimZone: pp.flank.watches as ZoneId, moveMode: "run", executeAtMs: 0, sourceActionId: "attack-postplant-flank:move" };
      }
      // Throw: gives up the held post-plant angle to go hunting for the retake, with no info.
      if (pp.retreatedAtMs === null && pushOut && this.throws(tm.id, rng)) {
        return pz === pushOut
          ? { playerId: c.playerId, kind: "hold", executeAtMs: 0, sourceActionId: "throw:overpeek-hold" }
          : { playerId: c.playerId, kind: "move", targetZone: pushOut, moveMode: "run", executeAtMs: 0, sourceActionId: "throw:overpeek" };
      }
      // A guard: holds the spike (aimZone) from the zone the plan names (on the spike / off it /
      // fallen back), or from where the post geometry puts it (auto).
      return { playerId: c.playerId, kind: "hold", aimZone: plantZone, ...(holdZone ? { targetZone: holdZone as ZoneId } : {}), executeAtMs: 0, sourceActionId: pp.retreatedAtMs !== null ? "attack-postplant-retreat" : "attack-postplant-hold" };
    });
    return this.applySaverHunt(view, held, plantZone, pos);
  }

  /** The post-plant contest without plant tactics (TeamPolicyOptions.plantTactics off): the calibrated rule. */
  private commitPostPlantContestLegacy(view: PolicyView, commands: readonly ActionCommand[], rng: RandomSource): ActionCommand[] {
    const out = commands.slice();
    if (view.side !== "attack") return out;
    const phase = view.spike.phase;
    if (phase !== "planted" && phase !== "defusing") return out;
    const pos = view.spike.position;
    if (!pos) return out;
    const plantZone = this.spatial.nearestZone({ x: pos.x, y: pos.y });
    // Where a thrower over-peeks to: one zone out of the site, toward the retake.
    const pushOut = this.spatial.findPath(plantZone, SAVE_FALLBACK_ZONE as ZoneId, "run")?.path[1];
    const held = out.map((c): ActionCommand => {
      if (c.kind === "useAbility" || c.kind === "defuse") return c; // keep util / (n/a on attack)
      const tm = view.teammates.find((p) => String(p.id) === String(c.playerId) && p.alive);
      if (!tm) return c;
      const pz = this.spatial.nearestZone({ x: tm.position.x, y: tm.position.y });
      const near = pz === plantZone || (this.spatial.shortestTravelTimeMs(pz, plantZone, "run") ?? Infinity) <= 3000;
      if (!near) return c; // far — let them rotate in / lurk
      // Throw: gives up the held post-plant angle to go hunting for the retake, with no info.
      if (pushOut && this.throws(tm.id, rng)) {
        return pz === pushOut
          ? { playerId: c.playerId, kind: "hold", executeAtMs: 0, sourceActionId: "throw:overpeek-hold" }
          : { playerId: c.playerId, kind: "move", targetZone: pushOut, moveMode: "run", executeAtMs: 0, sourceActionId: "throw:overpeek" };
      }
      return { playerId: c.playerId, kind: "hold", aimZone: plantZone, executeAtMs: 0, sourceActionId: "attack-postplant-hold" };
    });
    return this.applySaverHunt(view, held, plantZone, pos);
  }

  /**
   * ATTACK post-plant saver hunt (HANDOFF §5 P0-4, docs/handoff/maps-own-geometry.md). The big-map
   * detonation over-shoot is entirely in defence SAVE rounds: once the defence is man-down enough
   * that it cannot win a retake it hides a saver and lets the spike detonate. Standing on the spike
   * books a detonation the attack would, in real play, convert into an ELIMINATION by digging the
   * saver out — and pays for it with the duels the hidden holder wins, pulling the planted-round
   * mix and the attack over-performance back toward VCT. This hunts.
   *
   * Trigger reads observation + belief only (DECISION-004): with no defender currently visible, a
   * man-advantage whose own mirror of the defence give-up line puts a retake sub-threshold —
   *   lanchesterWinChance(enemiesBelievedAlive, attackersAlive, holderEdge) < retakeMinWinChance
   * — means "they are saving, not retaking", the exact read commitDefenseChase makes from the other
   * chair. Sticky for the round. No constant sets the count or the target: 1–2 guns go (keeping
   * max(1, believed enemies) on the spike sightline), onto the belief — the last-seen zone of a
   * still-unaccounted defender, else the nearest cached saver hide. Deterministic (no RNG).
   */
  private applySaverHunt(view: PolicyView, commands: ActionCommand[], plantZone: ZoneId, pos: Vector3): ActionCommand[] {
    if (!this.options.saverHunt || view.side !== "attack") return commands;
    const phase = view.spike.phase;
    if (phase !== "planted" && phase !== "defusing") return commands;
    const alive = view.teammates.filter((p) => p.alive);
    const enemy = view.knownEnemyAliveCount;
    if (enemy == null || enemy < 1 || alive.length === 0) return commands; // nobody to dig out
    const contact = view.observation.visibleEnemies.some((e) => e.currentlyVisible);
    const retakeChance = lanchesterWinChance(enemy, alive.length, this.tuning.postPlantHolderEdge);
    // Mirror of the defence give-up line: a retake the defence itself would not play → they save.
    const read = !contact && alive.length > enemy && retakeChance < this.tuning.retakeMinWinChance;
    if (!read && this.saverHunters.size === 0) return commands;

    // Keep the spike covered; spare the rest to hunt, 1–2, never stripping the watchers.
    const watchers = Math.max(1, enemy);
    const maxHunters = Math.min(2, enemy, alive.length - watchers);
    if (maxHunters < 1 && this.saverHunters.size === 0) return commands;

    const zoneOf = (p: (typeof alive)[number]) => this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
    // Candidate guns: the ones holding the spike (near it), least needed on the angle first
    // (most aggressive / best game sense leave to hunt — the mirror of the flank watcher pick).
    const near = (p: (typeof alive)[number]) => { const z = zoneOf(p); return z === plantZone || (this.spatial.shortestTravelTimeMs(z, plantZone, "run") ?? Infinity) <= 3000; };
    // Only a free gun hunts: a holder mid-ability or defusing keeps its command (the hunt leaves
    // utility and the defuse alone), so it is never reserved as a hunter — otherwise its slot is
    // spent and no gun actually leaves the spike.
    const overridable = new Set(commands.filter((c) => c.kind !== "useAbility" && c.kind !== "defuse").map((c) => String(c.playerId)));
    const holders = alive.filter((p) => near(p) && overridable.has(String(p.id)));
    // Where the saver is believed to be: last-seen zones of defenders no longer in sight, else the
    // cached hides that watch the spike from the defenders' side of the site.
    const seenZones = view.observation.visibleEnemies
      .filter((e) => !e.currentlyVisible)
      .map((e) => this.spatial.nearestZone({ x: e.lastSeenPosition.x, y: e.lastSeenPosition.y }))
      .filter((z) => z !== plantZone && this.spatial.isReachable(plantZone, z));
    const targets = (seenZones.length > 0 ? dedupeZones(seenZones) : this.saverZonesFor(plantZone)).slice(0, Math.max(1, maxHunters));
    if (targets.length === 0) return commands; // nothing to hunt toward — hold

    // Pick (and keep) the hunters: aggression · game sense first, nearer the target breaks ties.
    const want = Math.max(this.saverHunters.size, read ? Math.min(maxHunters, targets.length) : 0);
    const ranked = [...holders].sort((a, b) => {
      const pa = profileFor(a.id, this.profiles), pb = profileFor(b.id, this.profiles);
      const fa = pa.aggression + pa.decisionMaking, fb = pb.aggression + pb.decisionMaking;
      return fb - fa || (String(a.id) < String(b.id) ? -1 : 1);
    });
    for (const p of ranked) {
      if (this.saverHunters.size >= want) break;
      if (!this.saverHunters.has(String(p.id))) this.saverHunters.add(String(p.id));
    }
    if (this.saverHunters.size === 0) return commands;

    // Assign each hunter the nearest target and send it; it keeps the spike behind it if already there.
    const hunterList = alive.filter((p) => this.saverHunters.has(String(p.id)));
    return commands.map((c) => {
      const p = hunterList.find((h) => String(h.id) === String(c.playerId));
      if (!p || c.kind === "useAbility" || c.kind === "defuse") return c;
      const pz = zoneOf(p);
      const target = [...targets].sort((x, y) => this.legMs(pz, x) - this.legMs(pz, y))[0]!;
      return pz === target
        ? { playerId: c.playerId, kind: "hold", aimZone: target, executeAtMs: 0, sourceActionId: "attack-postplant-hunt:hold" }
        : { playerId: c.playerId, kind: "move", targetZone: target, aimZone: target, moveMode: "run", executeAtMs: 0, sourceActionId: "attack-postplant-hunt:move" };
    });
  }

  /**
   * Cached saver hides for a plant zone, the exact mirror of where postPlantSave/saveZone sends a
   * saving defender: it breaks line of sight with the spike and hides in the nearest zone the plant
   * CANNOT see, on its own side of the site (nearer the defender spawn than the plant). So the saver
   * sits OUT of the spike's sight on the defenders' ground — a defender the plant could be shot from
   * would not live to the detonation. Hunt those hides, nearest the spike first (the hunters sweep
   * the closest blind corners toward the defenders' spawn). Computed once per plant zone (O(zones),
   * cached); the map's own sightlines decide the hides, no map-specific data and no per-tick cost.
   */
  private saverZonesFor(plantZone: ZoneId): readonly ZoneId[] {
    const key = String(plantZone);
    let zs = this.saverZoneCache.get(key);
    if (!zs) {
      const spawn = SAVE_FALLBACK_ZONE as ZoneId;
      const plantToSpawn = this.legMs(plantZone, spawn);
      zs = this.spatial.allZones()
        .filter((z) => z !== plantZone
          && !this.spatial.hasLineOfSight(z, plantZone) // the saver breaks LOS with the spike (saveZone)
          && this.spatial.isReachable(plantZone, z)
          && this.legMs(z, spawn) < plantToSpawn) // between the site and the defenders' ground
        .sort((a, b) => this.legMs(plantZone, a) - this.legMs(plantZone, b));
      this.saverZoneCache.set(key, zs);
    }
    return zs;
  }
  /**
   * The attack's post-plant plan for the spot the spike lies on (PostPlantPlan, manager first,
   * then the IGL's call), decided at the plant and kept for the round — except falling back,
   * which is re-checked every decision:
   *   hold        manager's, else "auto" (each guard's post by geometry and game sense)
   *   offZone     of the attack's ways into the site, the one the largest share of which sees the
   *               spike (pointSight; whole-zone sight without it); null if none sees it
   *   flankWatch  manager's, else when the guards outnumber the ways a retake can come onto the
   *               spike (alive − 1 ≥ entries of the plant zone other than the attack's): a spare gun
   *   flank       the attack's main entry, watching the zone a defender comes round through (the
   *               step before it on defender spawn → main entry, if that route avoids the site)
   *   utility     manager's, else keep the team's last ground charge for after the plant
   *   outnumbered manager's; "auto" falls back when the known defenders outnumber the attack and
   *               its Lanchester chance in a straight fight is below the retake threshold
   *               (retakeMinWinChance: the defence's own give-up line, mirrored)
   */
  private postPlantDecision(view: PolicyView, pos: Vector3, plantZone: ZoneId): PostPlantDecision {
    const ctx = view.contextId;
    const spot = this.spotOf(pos, plantZone);
    const key = `${spot?.id ?? ""}|${Math.round(pos.x)},${Math.round(pos.y)}`;
    let st = this.postPlant;
    if (!st || st.contextId !== ctx || st.key !== key) {
      const plan = planForSpot<PostPlantPlan>(this.postPlantPlans, spot) ?? {};
      const tac = this.siteTacticsOf(plantZone);
      const share = (z: string) => this.options.pointSight ? this.options.pointSight(z, pos) : (this.spatial.hasLineOfSight(z as ZoneId, plantZone) ? 1 : 0);
      let offZone: string | null = null, bestShare = 0;
      for (const e of tac?.entries ?? []) { const v = share(e); if (v > bestShare) { bestShare = v; offZone = e; } }
      const alive = view.teammates.filter((p) => p.alive).length;
      const retakeWays = this.entriesOf(plantZone).filter((z) => !(tac?.entries ?? []).includes(String(z)) && String(z) !== ATTACK_FALLBACK_ZONE).length;
      const flankWatch = plan.flankWatch !== undefined ? plan.flankWatch === true : alive - 1 >= Math.max(1, retakeWays);
      let flank: PostPlantDecision["flank"] = null;
      if (flankWatch && tac?.mainEntry) {
        const route = this.spatial.findPath(SAVE_FALLBACK_ZONE as ZoneId, tac.mainEntry as ZoneId, "run")?.path;
        if (route && route.length >= 2 && !route.includes(plantZone)) flank = { zone: tac.mainEntry, watches: String(route[route.length - 2]) };
      }
      const decision: PostPlantDecision = {
        spot, hold: plan.hold ?? "auto", offZone, flankWatch: flankWatch && flank !== null, flank,
        utility: plan.utility && plan.utility !== "auto" ? plan.utility : "keepLast", outnumbered: plan.outnumbered ?? "auto", retreatedAtMs: null,
        byManager: Object.keys(plan),
      };
      st = this.postPlant = { contextId: ctx, key, plan, decision };
    }
    // falling back, once
    if (st.decision.retreatedAtMs === null && st.decision.offZone && st.decision.outnumbered !== "hold") {
      const alive = view.teammates.filter((p) => p.alive).length;
      const enemies = view.knownEnemyAliveCount;
      if (enemies != null && enemies > alive && alive > 0) {
        const fall = st.decision.outnumbered === "retreat" || lanchesterWinChance(alive, enemies) < this.tuning.retakeMinWinChance;
        if (fall) st.decision = { ...st.decision, retreatedAtMs: view.timeRemainingMs };
      }
    }
    return st.decision;
  }

  /**
   * Throws (쓰로잉): a player in a winning post-plant posture — an attacker holding the plant, a
   * defender staged for the group retake — sometimes breaks it and dry-peeks alone. Modelled as a
   * proportional-hazards process: while holding, the throw rate is
   *     λ = λ₀ · exp(β · z),   z = (aggression − ½) − (discipline − ½) − (decisionMaking − ½)
   * and the chance in one decision step Δt is p = 1 − e^(−λ·Δt). Sticky for the round. λ₀ is the
   * neutral-profile rate (tuning.throwRatePerSec); β = tuning.throwProfileBeta, so each +0.1 of z
   * multiplies the rate by e^(β/10).
   */
  private throws(playerId: PolicyView["teammates"][number]["id"], rng: RandomSource): boolean {
    const key = String(playerId);
    if (this.throwers.has(key)) return true;
    const p = throwChance(profileFor(playerId, this.profiles), DECISION_STEP_SEC, this.tuning, this.throwFloors?.get(key) ?? 0);
    if (rng.nextFloat() >= p) return false;
    this.throwers.add(key);
    return true;
  }

  /**
   * ATTACK pre-plant: play the round out, or save. The mirror of the defense's retake-or-save
   * (retakeViable): before the spike is down the attack still has to take a held site, so by
   * Lanchester's square law its chance is
   *     P(hit) = A² / (A² + κ · D²)       A attackers, D defenders alive, κ = holder edge
   * and below tuning.attackSaveMinWinChance the round is called lost: the survivors fall back to
   * their own spawn by the route of least exposure and keep their weapons, and the clock runs out.
   * With κ = 1 and the 0.09 threshold: 1v2 0.20 play · 2v4 0.20 play · 2v5 0.14 play · 1v3 0.10
   * play · 1v4 0.06 save · 1v5 0.04 save. The attack's threshold is its own tunable, separate from
   * the defense's retake threshold: before the plant the attack still holds the spike and the
   * choice of site, and real rounds rarely run out the clock. A lone hero-play profile
   * (aggression ≥ HERO_AGGRESSION) accepts tuning.heroMinWinChance if that is lower still.
   * Saving only makes sense with something to save: the round is given up only if a survivor holds
   * a weapon worth at least tuning.saveMinWeaponValue (default: the smallest loss bonus — what the
   * team gets for losing anyway). A pistol or a cheap SMG is not worth a round; they play it out.
   * With the match economy's per-player view (setSaveWorth) a gun also counts only if its holder
   * could not buy it back next round from their own credits — a rich player plays the round out.
   * The call is recorded as a plan revision, holds for the round, and is lifted only if the man
   * count comes back to even. Deterministic (no RNG draw). Returns the save orders, or null.
   */
  private commitAttackSave(view: PolicyView, plan: StandingPlan): ActionCommand[] | null {
    const phase = view.spike.phase;
    if (view.side !== "attack" || (phase !== "carried" && phase !== "dropped")) return null;
    const alive = view.teammates.filter((p) => p.alive);
    const enemies = view.knownEnemyAliveCount;
    if (alive.length === 0 || enemies == null || enemies <= 0) return null;
    if (plan.savedFrom && alive.length >= enemies) { // even again — the round is back on
      plan.revisions.push({ atMs: view.timeRemainingMs, from: "save", to: plan.savedFrom, reason: `man count even again (${alive.length}v${enemies}) — play it out` });
      plan.strategy = plan.savedFrom;
      plan.savedFrom = null;
    }
    if (!plan.savedFrom) {
      const t = this.tuning;
      const hero = alive.length === 1 && profileFor(alive[0]!.id, this.profiles).aggression >= HERO_AGGRESSION;
      const chance = lanchesterWinChance(alive.length, enemies, t.postPlantHolderEdge);
      const floor = hero ? Math.min(t.heroMinWinChance, t.attackSaveMinWinChance) : t.attackSaveMinWinChance;
      if (chance >= floor) return null;
      const price = this.options.weaponPrice;
      const priceWorth = (p: (typeof alive)[number]) => !price || (price(String(p.weapon?.weaponId ?? "")) ?? 0) >= t.saveMinWeaponValue;
      // The gun must be worth keeping at all (price rule), and — when the match economy says so —
      // its holder must be unable to buy it back next round with their own credits.
      const worthSaving = alive.some((p) => priceWorth(p) && (this.saveWorth?.get(String(p.id)) ?? true));
      if (!worthSaving) return null; // nothing worth keeping — play the round out
      plan.revisions.push({
        atMs: view.timeRemainingMs, from: plan.strategy, to: "save",
        reason: `round lost ${alive.length}v${enemies} before the plant (Lanchester ${chance.toFixed(2)} < ${floor}) — save`,
      });
      plan.savedFrom = plan.strategy;
      plan.strategy = "save";
      plan.decidedAtMs = view.timeRemainingMs;
    }
    const home = ATTACK_FALLBACK_ZONE as ZoneId;
    const hasHome = this.spatial.getZoneMeta(home) !== undefined;
    return alive.map((p): ActionCommand => {
      const pz = this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
      return !hasHome || pz === home || !this.spatial.isReachable(pz, home)
        ? { playerId: p.id, kind: "hold", executeAtMs: 0, sourceActionId: "attack-save:hold" }
        : { playerId: p.id, kind: "move", targetZone: home, moveMode: "run", executeAtMs: 0, sourceActionId: "attack-save:move" };
    });
  }

  /**
   * Hit timing (tuning.hitHoldMeanMs / slowCommitHazardPerSec; docs/STAT_OUTCOME_MATRIX.md §10).
   * Off (both 0, the default) it draws nothing and changes nothing. On:
   *  - execute calls (a/b/cExecute as the opening): the hold at the staging zones is drawn once,
   *      hold = H·E,  E ~ Exp(1),  H = hitHoldMeanMs · e^(−g·(Ā − 0.5))   (eco: H = 0)
   *  - slow plays (default / mid, undecided): each decision the call comes up with probability
   *      1 − e^(−h·Δt),  h = slowCommitHazardPerSec · e^(g·(Ā − 0.5)),  after slowCommitMinElapsedMs
   * Ā = mean aggression (entryAggression) of the living attackers, g = hitAggressionGain: an
   * aggressive team hits sooner, a patient one waits for its read.
   */
  private paceHit(view: PolicyView, plan: StandingPlan, rng: RandomSource): void {
    if (view.side !== "attack") return;
    const holdMean = this.tuning.hitHoldMeanMs ?? 0;
    const hazard = this.tuning.slowCommitHazardPerSec ?? 0;
    if (holdMean <= 0 && hazard <= 0) return;
    const living = view.teammates.filter((p) => p.alive);
    if (living.length === 0) return;
    const gain = this.tuning.hitAggressionGain ?? HIT_AGGRESSION_GAIN;
    const agg = living.reduce((s, p) => s + profileFor(p.id, this.profiles).aggression, 0) / living.length;
    const hit = plan.hit ??= { holdMs: null, atClockMs: null, aliveAtStage: living.length, hazardClockMs: view.timeRemainingMs, called: false };
    const isExecute = plan.opening === "aExecute" || plan.opening === "bExecute" || plan.opening === "cExecute";
    if (holdMean > 0 && hit.holdMs === null && isExecute && !plan.uncommitted && plan.objective) {
      const H = isEco(view) ? 0 : holdMean * Math.exp(-gain * (agg - 0.5));
      hit.holdMs = H > 0 ? -H * Math.log(1 - rng.nextFloat()) : 0;
    }
    if (hazard > 0 && plan.uncommitted && !hit.called) {
      const dt = hit.hazardClockMs - view.timeRemainingMs;
      hit.hazardClockMs = view.timeRemainingMs;
      const age = ROUND_LENGTH_MS - view.timeRemainingMs;
      if (dt > 0 && age >= (this.tuning.slowCommitMinElapsedMs ?? SLOW_COMMIT_MIN_ELAPSED_MS)) {
        const h = hazard * Math.exp(gain * (agg - 0.5));
        if (rng.nextFloat() < 1 - Math.exp(-h * dt / 1000)) hit.called = true;
      }
    }
  }

  /** Staged execute: go now? (No hold drawn → yes, the old path.) The hold breaks on a man up, a man lost, or its clock. */
  private hitReady(view: PolicyView, plan: StandingPlan): boolean {
    const hit = plan.hit;
    if (!hit || hit.holdMs === null || hit.holdMs <= 0) return true;
    const alive = view.teammates.filter((p) => p.alive).length;
    if (hit.atClockMs === null) { hit.atClockMs = view.timeRemainingMs - hit.holdMs; hit.aliveAtStage = alive; }
    const enemies = view.knownEnemyAliveCount;
    return view.timeRemainingMs <= hit.atClockMs || alive < hit.aliveAtStage || (enemies != null && enemies < alive);
  }

  /**
   * ATTACK slow play: with no site named, the team takes forward lanes on both sides, HOLDS them
   * (stationary and pre-aimed — a defender who over-extends walks into a set-up gun) and burns
   * clock while information comes in. It commits to a site when
   *  - it is a player up (a pick was found — hit while they are short), or
   *  - the clock reaches the commit clock (slowCommitClockMs: the latest the whole team still makes a cross-map execute).
   * The site is the one this round's evidence shows thinner, with the cross-round read of their
   * defense behind it; the choice is recorded as a plan revision with its reason.
   */
  private commitSlowPlan(view: PolicyView, plan: StandingPlan, rng: RandomSource): void {
    if (view.side !== "attack" || !plan.uncommitted) return;
    const alive = view.teammates.filter((p) => p.alive).length;
    const enemies = view.knownEnemyAliveCount;
    const up = enemies != null && enemies < alive;
    const late = view.timeRemainingMs <= this.slowCommitClockMs(view);
    // Mid taken: the defence has to guess now — hit before it adjusts (mid-control.ts).
    const mid = plan.mid;
    const midHeld = !!mid && mid.call.stance === "contest" && !mid.abandoned && mid.heldAtMs !== null
      && this.midOwn(plan) >= DEFAULT_MID_CONTROL_TUNING.holdThreshold && mid.heldAtMs - view.timeRemainingMs >= MID_COMMIT_AFTER_MS;
    // Hit timing: the IGL's call came up (slow-play call hazard, paceHit).
    const called = plan.hit?.called === true;
    if (!up && !late && !midHeld && !called) return;
    const site = (letter: "A" | "B" | "C"): ZoneId | null =>
      this.spatial.zonesByType("site").find((z) => this.spatial.isPlantableZone(z) && siteLetter(this.spatial, z) === letter) ?? null;
    const a = site("A");
    const b = site("B");
    const c = site("C");
    if (!a || !b) { plan.objective = a ?? b; plan.uncommitted = false; return; }
    const bias = enemySiteBias(view, this.spatial);
    const defA = this.opponentRead ? tendencyLean(this.opponentRead.defenseSite, "A") : 0;
    if (c) {
      // Three sites: each weighted by how much thinner it looks than the most defended of the
      // other two, the A/B read behind it, and the side already held.
      const of = { A: bias.A, B: bias.B, C: bias.C ?? 0 };
      const thin = (k: "A" | "B" | "C"): number => 1 + Math.max(0, Math.max(...(["A", "B", "C"] as const).filter((o) => o !== k).map((o) => of[o])) - of[k]);
      const held = (z: ZoneId): number => (plan.slowSide === z ? SLOW_SIDE_PREFERENCE : 1);
      const w = [thin("A") * (1 + Math.max(0, -defA)) * held(a), thin("B") * (1 + Math.max(0, defA)) * held(b), thin("C") * held(c)];
      let r = rng.nextFloat() * (w[0]! + w[1]! + w[2]!);
      plan.objective = (r -= w[0]!) < 0 ? a : (r -= w[1]!) < 0 ? b : c;
    } else {
    // The side already held is the cheap choice (no cross-map rotate); evidence can outweigh it.
    const wA = (1 + Math.max(0, bias.B - bias.A)) * (1 + Math.max(0, -defA)) * (plan.slowSide === a ? SLOW_SIDE_PREFERENCE : 1);
    const wB = (1 + Math.max(0, bias.A - bias.B)) * (1 + Math.max(0, defA)) * (plan.slowSide === b ? SLOW_SIDE_PREFERENCE : 1);
    plan.objective = rng.nextFloat() * (wA + wB) < wA ? a : b;
    }
    plan.uncommitted = false;
    plan.executeGo = false;
    plan.revisions.push({
      atMs: view.timeRemainingMs, from: `${plan.strategy} (slow)`, to: `commit ${siteLetter(this.spatial, plan.objective)}`,
      reason: up ? `player advantage ${alive}v${enemies} — hit while they are short` : midHeld && !late ? "mid is held — hit before the defence adjusts" : called && !late ? "the call — enough read to commit" : "clock — commit with the information gathered",
    });
    // With mid held and no read of where the defence is thin, the mid party can sell the other
    // site first: it stands between the two and its noise is believable on either. An IGL does
    // this in proportion to how well the team reads the game (mean decisionMaking above ¼, at
    // most every second time), and only with the clock to make the show and still cross.
    if (midHeld && !c && plan.objective && Math.abs(bias.A - bias.B) < 0.5 && mid) {
      const living = view.teammates.filter((p) => p.alive);
      const dm = living.reduce((sum, p) => sum + profileFor(p.id, this.profiles).decisionMaking, 0) / Math.max(1, living.length);
      const holder = view.spike.holderId ? String(view.spike.holderId) : null;
      const showers = mid.party.filter((id) => id !== holder && living.some((p) => String(p.id) === id));
      const clockOk = view.timeRemainingMs - FEINT_SHOW_MS > this.slowCommitClockMs(view);
      if (showers.length > 0 && living.length - showers.length >= 2 && clockOk && rng.nextFloat() < Math.min(0.5, Math.max(0, dm - 0.25))) {
        const other = plan.objective === a ? b : a;
        const from = plan.strategy;
        plan.strategy = plan.objective === b ? "fakeAtoB" : "fakeBtoA";
        plan.feint = { site: other, untilClockMs: view.timeRemainingMs - FEINT_SHOW_MS };
        plan.showers = showers;
        plan.decidedAtMs = view.timeRemainingMs;
        mid.fake = true;
        plan.revisions.push({ atMs: view.timeRemainingMs, from, to: plan.strategy, reason: `mid is held and neither site reads thin — the mid party shows ${siteLetter(this.spatial, other)}, the team hits ${siteLetter(this.spatial, plan.objective)}` });
      }
    }
  }

  /**
   * The latest round clock (ms remaining) at which a slow plan must name its site: late enough to
   * have used the round, early enough that the WHOLE team still makes the hit. The execute is
   * forced when the clock reaches (farthest player's run to the site + plant + margin); for that
   * player to be staged with the others before then it needs its run to the staging zone on top.
   * The site is not chosen yet, so the worst case over the sites counts. Never later than
   * SLOW_COMMIT_CLOCK_MS. (A fixed 40 s left the lurker on the far side every time: the clock
   * forced the hit two seconds after the commit and four players went in without the fifth.)
   */
  private slowCommitClockMs(view: PolicyView): number {
    let need = 0;
    for (const p of view.teammates) {
      if (!p.alive) continue;
      const pz = this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
      for (const site of this.plantableSites()) {
        const route = this.planRoute(pz, site).route;
        const toSite = this.routeCost(route, () => false).travelMs;
        const toStage = this.routeCost(this.planRoute(pz, this.stagingZone(pz, site)).route, () => false).travelMs;
        if (Number.isFinite(toSite + toStage)) need = Math.max(need, toSite + toStage);
      }
    }
    return Math.max(SLOW_COMMIT_CLOCK_MS, need + PLANT_DURATION_MS + EXECUTE_TIME_MARGIN_MS);
  }

  /**
   * Lane the slow-playing team holds together: two zones short of the provisional site (a forward
   * lane, not the site's doorway). The side is drawn once per plan; the commit may still switch.
   */
  private slowLane(plan: StandingPlan, from: ZoneId): ZoneId {
    const side = plan.slowSide;
    if (!side) return from;
    const path = this.spatial.findPath(from, side, "run")?.path;
    if (!path || path.length < 3) return from;
    return path[Math.max(0, path.length - 3)]!;
  }

  /**
   * ATTACK pre-plant: the plan is executed as a team, in phases, instead of five players each
   * walking in on their own draw.
   *   show   (fakes only) — non-carriers close on the feint site up to the last zone it cannot
   *            see: presence, no commit. (Standing in the site's doorway is not a show, it is a
   *            fight the team did not plan — and it was losing it.)
   *   stage  — everyone closes to a staging zone on their own route to the objective, out of the
   *            site's sight (so different routes give a split entry).
   *   go     — called once every alive attacker is staged, or when the clock forces it (slowest
   *            travel + plant + margin); sticky for the round. Everyone enters the objective.
   * Every move goes by the route of least exposure (planRoute) and carries the zone to watch on
   * arrival. A player keeps their own choice to cast an ability. The lurker is special only while
   * a slow play is undecided (it holds the far side); once a site is named it joins the team. The
   * carrier never shows on a fake; on "go" it enters with the team and plants (commitSpikeCarrier).
   */
  private commitPlanMovement(view: PolicyView, plan: StandingPlan, commands: readonly ActionCommand[], roleOf: ReadonlyMap<string, string>): ActionCommand[] {
    if (view.side !== "attack") return commands.slice();
    const phase = view.spike.phase;
    if (phase !== "carried" && phase !== "dropped") return commands.slice();
    const holderId = view.spike.holderId ? String(view.spike.holderId) : null;
    type Mate = PolicyView["teammates"][number];
    const zoneOf = (p: Mate) => this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
    // Go to `target` by the route of least exposure (planRoute) and watch `aim` on arrival: a
    // player who stops with no aim faces wherever the engine defaults to, not what the plan watches.
    // The pace is a decision (movement.ts): the phase gives the intent, the player's position says
    // whether a run would be heard, and the clock says whether walking is still affordable.
    const order = (p: Mate, pz: ZoneId, target: ZoneId, aim: ZoneId, tag: string, intent: MoveIntent, then: ZoneId | null = plan.objective): ActionCommand => {
      if (target === pz) return { playerId: p.id, kind: "hold", aimZone: aim, executeAtMs: 0, sourceActionId: `plan:${tag}-hold` };
      const moveMode = this.paceFor(view, p, intent, intent === "quiet" ? this.quietSlackMs(view, pz, target, then) : 0);
      return { playerId: p.id, kind: "move", targetZone: this.planRoute(pz, target).waypoint, aimZone: aim, moveMode, executeAtMs: 0, sourceActionId: `plan:${tag}-move` };
    };
    // A mid-party order: straight to the zone (the party's way is through mid, not round it).
    const midOrder = (p: Mate, pz: ZoneId, target: ZoneId, aim: ZoneId, tag: string, intent: MoveIntent): ActionCommand => {
      if (target === pz) return { playerId: p.id, kind: "hold", aimZone: aim, executeAtMs: 0, sourceActionId: `mid:${tag}-hold` };
      const moveMode = this.paceFor(view, p, intent, intent === "quiet" ? this.quietSlackMs(view, pz, target, plan.objective) : 0);
      return { playerId: p.id, kind: "move", targetZone: target, aimZone: aim, moveMode, executeAtMs: 0, sourceActionId: `mid:${tag}-move` };
    };
    // The mid party's staging zone for the hit (its own lane onto the site), or null: with the team.
    const midStageOf = (id: string, pz: ZoneId, site: ZoneId): ZoneId | null =>
      this.inMidParty(plan, id) && id !== holderId ? (pz === site ? site : this.midStage(pz, site)) : null;
    const isLurker = (id: string) => roleOf.get(id) === "lurker" && id !== holderId;
    // The lurk (slow play only): hold the approach to the site the team is NOT playing toward, out
    // of that site's sight — map presence on the far side — until the team commits to a site; then
    // the lurker collapses onto the objective and the execute waits for it like for anyone else.
    const lurk = (p: Mate, pz: ZoneId, teamSide: ZoneId | null): ActionCommand | null => {
      const far = this.plantableSites().find((z) => z !== teamSide) ?? null;
      if (!teamSide || !far) return null;
      return order(p, pz, this.stagingZone(pz, far), far, "lurk", "quiet", null);
    };

    if (plan.uncommitted) {
      // Slow play: take a lane and hold it, quietly. A player's own choice to cast an ability is kept.
      return commands.map((c) => {
        const id = String(c.playerId);
        const p = view.teammates.find((t) => String(t.id) === id && t.alive);
        if (!p || c.kind === "useAbility") return c;
        const pz = zoneOf(p);
        // The mid party takes mid: it goes to where the two sides meet and holds it, watching the
        // defenders' way in. The rest hold their lane as on any slow play.
        if (this.inMidParty(plan, id)) {
          const take = this.midTake();
          if (take) return midOrder(p, pz, take.zone, take.aim, "take", "quiet");
        }
        if (isLurker(id)) return lurk(p, pz, plan.slowSide) ?? c;
        const lane = this.slowLane(plan, pz);
        return lane === pz
          ? { playerId: c.playerId, kind: "hold", ...(plan.slowSide ? { aimZone: plan.slowSide } : {}), executeAtMs: 0, sourceActionId: "plan:slow-hold" }
          : { playerId: c.playerId, kind: "move", targetZone: lane, ...(plan.slowSide ? { aimZone: plan.slowSide } : {}), moveMode: this.paceFor(view, p, "quiet", this.quietSlackMs(view, pz, lane, plan.slowSide)), executeAtMs: 0, sourceActionId: "plan:slow-move" };
      });
    }
    if (!plan.objective) return commands.slice();
    const objective = plan.objective;
    const alive = view.teammates.filter((p) => p.alive);
    // A fake's show is made by a few players, chosen once: the most aggressive who are not carrying
    // the spike. The body of the team — and the spike — goes to the real site, quietly. A team too
    // short to split (fewer than three alive) does not fake: it plays the objective straight.
    if (plan.feint && plan.showers === null) {
      const candidates = alive.filter((p) => String(p.id) !== holderId)
        .map((p) => ({ id: String(p.id), aggression: profileFor(p.id, this.profiles).aggression }))
        .sort((a, b) => b.aggression - a.aggression || (a.id < b.id ? -1 : 1));
      plan.showers = candidates.slice(0, Math.max(0, Math.min(FEINT_SHOW_SIZE, alive.length - 2))).map((c) => c.id);
      if (plan.showers.length === 0) plan.feint = null;
    }
    const showing = plan.feint !== null && view.timeRemainingMs > plan.feint.untilClockMs;
    const isShower = (id: string) => showing && (plan.showers?.includes(id) ?? false);
    // The execute waits for everyone who is going to make it. While the show lasts the showers are
    // across the map by design; when its window closes they come round to the real site, and the
    // hit is the whole team — on a defense that may by then be looking the other way.
    const team = alive;

    if (!showing && !plan.executeGo) {
      let staged = true;
      let slowest = 0;
      for (const p of team) {
        const pz = zoneOf(p);
        const midStage = midStageOf(String(p.id), pz, objective);
        if (pz !== objective && pz !== (midStage ?? this.stagingZone(pz, objective))) staged = false;
        slowest = Math.max(slowest, this.routeCost(this.planRoute(pz, objective).route, () => false).travelMs);
      }
      const clockForced = view.timeRemainingMs <= slowest + PLANT_DURATION_MS + EXECUTE_TIME_MARGIN_MS;
      if (clockForced || (staged && this.hitReady(view, plan))) plan.executeGo = true;
    }

    return commands.map((c) => {
      const id = String(c.playerId);
      const p = view.teammates.find((t) => String(t.id) === id && t.alive);
      if (!p || c.kind === "useAbility" || c.kind === "plant") return c;
      const pz = zoneOf(p);
      // The mid party comes onto the site by mid's own way in — the second lane of a split hit.
      const midStage = isShower(id) ? null : midStageOf(id, pz, objective);
      if (midStage) {
        if (plan.mid) plan.mid.split = true;
        return plan.executeGo ? midOrder(p, pz, objective, objective, "go", "fast") : midOrder(p, pz, midStage, objective, "stage", "quiet");
      }
      // go: speed decides the entry — everyone runs.
      if (plan.executeGo) return order(p, pz, objective, objective, "go", "fast");
      // show: the few showers RUN, on purpose, where the feint site can hear them but not see them.
      if (isShower(id)) return order(p, pz, this.showTarget(plan, id, pz, plan.feint!.site), plan.feint!.site, "feint", "loud");
      // stage: close on the objective unannounced — walk wherever a run would be heard, while the clock allows.
      return order(p, pz, this.stagingZone(pz, objective), objective, "stage", "quiet");
    });
  }

  /**
   * Where a shower runs to next. A show has to keep making noise, and footsteps are only made
   * while moving: the shower runs a short patrol between the feint site's staging zone (the last
   * zone the site cannot see) and the zone behind it on the way home — both out of the site's
   * sight. With nothing hidden behind the staging zone it simply holds there.
   */
  private showTarget(plan: StandingPlan, id: string, pz: ZoneId, feintSite: ZoneId): ZoneId {
    const stage = pz === feintSite ? pz : this.stagingZone(pz, feintSite);
    const home = ATTACK_FALLBACK_ZONE as ZoneId;
    const behind = stage !== home ? this.spatial.findPath(stage, home, "run")?.path[1] ?? null : null;
    const back = behind && behind !== feintSite && !this.spatial.hasLineOfSight(behind, feintSite) ? behind : null;
    if (!back) return stage;
    if (pz === stage) plan.patrolLeg.set(id, "back");
    else if (pz === back) plan.patrolLeg.set(id, "out");
    return plan.patrolLeg.get(id) === "back" ? back : stage;
  }

  // ---- walk or run ------------------------------------------------------------------------

  /** Run-time legs summed at walking pace along a route. */
  private walkMs(route: readonly ZoneId[]): number {
    let ms = 0;
    for (let i = 0; i + 1 < route.length; i++) ms += this.spatial.shortestTravelTimeMs(route[i]!, route[i + 1]!, "walk") ?? Infinity;
    return ms;
  }

  /**
   * Clock the ATTACK still has in hand if it does the quiet move at walking pace: time remaining
   * − (walk to `target` + run from there onto the site `then` + plant + the execute margin).
   * Negative → walking would cost the plant, so the move is run.
   */
  private quietSlackMs(view: PolicyView, from: ZoneId, target: ZoneId, then: ZoneId | null): number {
    const walk = this.walkMs(this.planRoute(from, target).route);
    const entry = then && then !== target ? this.legMs(target, then) : 0;
    return view.timeRemainingMs - (walk + entry + PLANT_DURATION_MS + EXECUTE_TIME_MARGIN_MS);
  }

  /**
   * Whether a run at `position` would be heard by an enemy the team believes to be in range:
   * within the footstep radius of a place enemies are believed to be. The attack assumes the
   * sites are held (that is what a defense is) and adds every enemy it has seen; the defense has
   * no such map of the attack and goes by what it has seen and heard. Without zone positions
   * (no `zonePosition` lookup) the radius is applied as a run-travel time to the site instead.
   */
  private audible(view: PolicyView, position: Vector3): boolean {
    const radius = this.options.footstepRadiusUnits ?? DEFAULT_FOOTSTEP_RADIUS_UNITS;
    const listeners: Vector3[] = view.observation.visibleEnemies.map((e) => e.lastSeenPosition);
    if (view.side === "defense") {
      for (const s of view.observation.audibleEvents) listeners.push(s.approxPosition);
      return withinEarshot(position, listeners, radius);
    }
    if (withinEarshot(position, listeners, radius)) return true;
    const lookup = this.options.zonePosition;
    const here = this.spatial.nearestZone({ x: position.x, y: position.y });
    for (const site of this.spatial.zonesByType("site")) {
      const at = lookup?.(String(site));
      if (at ? withinEarshot(position, [at], radius) : this.legMs(here, site) <= (radius / RUN_UNITS_PER_SEC) * 1000) return true;
    }
    return false;
  }

  /** The pace of one move (movement.ts): the plan phase's intent, who can hear, and the clock. */
  private paceFor(view: PolicyView, p: PolicyView["teammates"][number], intent: MoveIntent, slackMs: number): MoveMode {
    return chooseMoveMode({ intent, audible: intent === "quiet" ? this.audible(view, p.position) : true, slackMs });
  }

  /** What a defender standing on a zone watches: from the map's tactics, else Ascent's table. */
  private aimOf(zone: ZoneId | string): ZoneId | undefined {
    const t = this.options.tactics;
    return (t ? t.aim[String(zone)] : DEFENSE_AIM[String(zone)]) as ZoneId | undefined;
  }

  /** Zones to smoke for an execute onto a zone: from the map's tactics, else Ascent's table. */
  private smokeTargets(zone: ZoneId | string): readonly string[] {
    const t = this.options.tactics;
    return (t ? t.smokes[String(zone)] : SMOKE_TARGETS[String(zone)]) ?? [];
  }

  /** The letters of the map's sites ("A", "B", and "C" on a three-site map). */
  private siteLetters(): readonly string[] {
    if (!this.lettersCache) {
      const t = this.options.tactics;
      this.lettersCache = t ? t.sites.map((s) => s.site) : [...new Set(this.plantableSites().map((z) => siteLetter(this.spatial, z)).filter((l): l is string => l !== null))];
    }
    return this.lettersCache;
  }
  private lettersCache: readonly string[] | null = null;

  /** Every plantable site zone, in map order. */
  private plantableSites(): readonly ZoneId[] {
    return this.spatial.zonesByType("site").filter((z) => this.spatial.isPlantableZone(z));
  }

  /** Zones the defense watches from its sites: each site and everything a site has a sightline onto. */
  private siteWatched(): ReadonlySet<string> {
    if (!this.watchedCache) {
      const w = new Set<string>();
      for (const site of this.spatial.zonesByType("site")) {
        w.add(String(site));
        for (const z of this.spatial.visibleZonesFrom(site)) w.add(String(z));
      }
      this.watchedCache = w;
    }
    return this.watchedCache;
  }

  /** Travel time of a route, and how much of it is spent in zones for which `seen` holds. */
  private routeCost(route: readonly ZoneId[], seen: (z: ZoneId) => boolean | number): { travelMs: number; exposedMs: number } {
    let travelMs = 0;
    let exposedMs = 0;
    for (let i = 0; i + 1 < route.length; i++) {
      const leg = this.legMs(route[i]!, route[i + 1]!);
      travelMs += leg;
      exposedMs += leg * Number(seen(route[i]!));
    }
    return { travelMs, exposedMs };
  }

  /**
   * The attack's route between two zones — a minimal-exposure path, like the retake approach. The
   * shortest path between the two halves of the map runs across defended ground (through a site
   * or its doorway); a team that is rotating does not walk its spike through the site it just
   * decided not to hit. Two candidates are compared: the direct shortest path, and the path back
   * through the team's own spawn. The one that spends less time in zones the sites watch wins
   * (ties: the faster). `waypoint` is the zone to order the player to — the destination itself, or
   * the spawn while the route still has to go around.
   */
  private planRoute(from: ZoneId, to: ZoneId): { route: readonly ZoneId[]; waypoint: ZoneId } {
    if (from === to) return { route: [from], waypoint: to };
    // With mid held, mid is the attack's own ground: time spent in it is not time under the sites' eyes.
    const midOpen = this.midOpen;
    const key = `${String(from)}>${String(to)}${midOpen ? "|mid" : ""}`;
    const hit = this.routeCache.get(key);
    if (hit) return hit;
    const direct = this.spatial.findPath(from, to, "run")?.path ?? null;
    const spawn = ATTACK_FALLBACK_ZONE as ZoneId;
    let around: ZoneId[] | null = null;
    if (from !== spawn && to !== spawn && this.spatial.getZoneMeta(spawn)) {
      const out = this.spatial.findPath(from, spawn, "run")?.path;
      const back = this.spatial.findPath(spawn, to, "run")?.path;
      if (out && back) around = [...out, ...back.slice(1)];
    }
    let result: { route: readonly ZoneId[]; waypoint: ZoneId };
    if (!direct || !around) {
      result = direct ? { route: direct, waypoint: to } : around ? { route: around, waypoint: spawn } : { route: [from, to], waypoint: to };
    } else {
      const watched = this.siteWatched();
      const mids = this.midZones();
      const seen = (z: ZoneId) => watched.has(String(z)) && !(midOpen && mids.has(String(z)));
      const d = this.routeCost(direct, seen);
      const a = this.routeCost(around, seen);
      const goAround = a.exposedMs < d.exposedMs || (a.exposedMs === d.exposedMs && a.travelMs < d.travelMs);
      result = goAround ? { route: around, waypoint: spawn } : { route: direct, waypoint: to };
    }
    this.routeCache.set(key, result);
    return result;
  }

  /** ATTACK: the team believes it holds mid this decision (set in decideWithTrace; read by planRoute). */
  private midOpen = false;

  /**
   * Where a player waits before the team enters `site`: the last zone of its route (planRoute) the
   * site has no sightline onto. Players on different routes stage on different entries.
   */
  private stagingZone(from: ZoneId, site: ZoneId): ZoneId {
    if (from === site) return site;
    const route = this.planRoute(from, site).route;
    for (let i = route.length - 2; i >= 0; i--) {
      if (!this.spatial.hasLineOfSight(route[i]!, site)) return route[i]!;
    }
    return from;
  }

  private commitSpikeCarrier(
    view: PolicyView,
    strategy: TeamStrategy,
    commands: readonly ActionCommand[],
    objective: ZoneId | null = null,
    executeGo = true,
  ): ActionCommand[] {
    const out = commands.slice();
    const holderId = view.spike.holderId;
    const phase = view.spike.phase;
    const canPlant = phase === "carried" || phase === "planting" || phase === "dropped";
    if (view.side !== "attack" || !canPlant || strategy === "save") return out;
    const put = (cmd: ActionCommand) => {
      const idx = out.findIndex((c) => String(c.playerId) === String(cmd.playerId));
      if (idx >= 0) out[idx] = cmd;
      else out.push(cmd);
    };

    // Dropped spike (carrier died): the nearest attacker goes back for it — no spike, no plant.
    if (!holderId) {
      const pos = view.spike.position;
      if (!pos) return out;
      const spikeZone = this.spatial.nearestZone({ x: pos.x, y: pos.y });
      let best: (typeof view.teammates)[number] | null = null;
      let bestMs = Infinity;
      for (const p of view.teammates) {
        if (!p.alive) continue;
        const pz = this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
        const t = pz === spikeZone ? 0 : this.spatial.shortestTravelTimeMs(pz, spikeZone, "run");
        if (t !== null && t < bestMs) { bestMs = t; best = p; }
      }
      if (best && bestMs > 0) put({ playerId: best.id, kind: "move", targetZone: spikeZone, moveMode: "run", executeAtMs: 0, sourceActionId: "spike-recover" });
      return out;
    }

    const carrier = view.teammates.find((p) => String(p.id) === String(holderId) && p.alive);
    if (!carrier) return out;

    const carrierZone = this.spatial.nearestZone({ x: carrier.position.x, y: carrier.position.y });
    // The plan's objective site; the nearest site only when the plan has none or it is unreachable.
    const site = objective && this.spatial.isReachable(carrierZone, objective) ? objective : this.nearestPlantableSite(carrierZone);
    // Plant on the site the plan is for — not on whichever plantable zone the carrier happens to
    // be crossing (a rotation through the other site used to start a plant there and walk off it).
    if (this.spatial.isPlantableZone(carrierZone) && (!site || carrierZone === site)) {
      put({ playerId: carrier.id, kind: "plant", targetZone: carrierZone, executeAtMs: 0, sourceActionId: "carrier-commit:plant" });
      return out;
    }
    if (!site) return out; // no reachable plantable site — leave the carrier's drawn command
    // Before the execute is called the carrier stages with the team (commitPlanMovement); once it
    // is, or when there is no team plan to wait on, the carrier goes for the site.
    if (!executeGo) return out;
    put({ playerId: carrier.id, kind: "move", targetZone: this.planRoute(carrierZone, site).waypoint, moveMode: "run", executeAtMs: 0, sourceActionId: "carrier-commit:move" });
    return out;
  }

  /**
   * DEFENSE, before the plant: a defender changing position (a stack, a rotation, going back to its
   * post) goes round the ground the attack holds first (MapTactics.attackerGround) where the map
   * allows. The shortest way between two sites runs through the attackers' lobbies on several maps
   * (Split: A Site > A Main > A Lobby > Sewer > B; Icebox: through Mid Blue); a defender taking it
   * walks alone into five attackers in the first ten seconds. The zone it stands in and the zone it
   * is sent to are never priced, so a deliberate push still goes where it is told.
   */
  private defenseRoutesOnOwnGround(view: PolicyView, plan: StandingPlan, commands: readonly ActionCommand[]): ActionCommand[] {
    if (view.side !== "defense" || !this.options.tactics?.attackerGround) return commands.slice();
    const ground = this.enemyGround(plan);
    if (ground.size === 0) return commands.slice();
    const midLost = !!plan.mid && ownControl(plan.mid.c, "defense") <= -DEFAULT_MID_CONTROL_TUNING.holdThreshold;
    const phase = view.spike.phase;
    if (phase !== "carried" && phase !== "dropped") return commands.slice();
    return commands.map((c) => {
      if (c.kind !== "move" || !c.targetZone || (c.routePreference && c.routePreference !== "FASTEST")) return c;
      const me = view.teammates.find((p) => String(p.id) === String(c.playerId));
      const own = me ? String(this.spatial.nearestZone({ x: me.position.x, y: me.position.y })) : "";
      const zoneCosts: Record<string, number> = {};
      for (const z of ground) if (z !== String(c.targetZone) && z !== own) zoneCosts[z] = ENEMY_GROUND_COST;
      if (midLost && plan.mid && String(c.sourceActionId ?? "").startsWith("rotate:")) plan.mid.rotatedAround = true;
      return Object.keys(zoneCosts).length ? { ...c, routePreference: "SAFEST" as const, zoneCosts } : c;
    });
  }

  /**
   * DEFENSE pre-plant hold (opening-duel fix): the combat engine grants a stationary defender a
   * pre-aim first-contact edge (preAim = seesEnemy && !enemySeesSelf && !moving). The stochastic
   * draw had defenders move/save off their anchors ~28% of decisions, trading away that edge and
   * walking into attackers — so attackers won 0.75 of opening duels (ScriptedPolicy, which holds
   * anchors, wins only ~0.45). Defenders START on their anchors in the round, so on the
   * no-info hold (`defaultHold`) a move/save is abandoning a held angle: convert those to a hold
   * at the defender's current zone. Peeks (stationary info) and abilities are kept; a deliberate
   * push happens under the aggroPush strategy, which is left to the draw (not a holding strategy).
   */
  /**
   * Before the plant, a defender with a close-range gun (a shotgun on an eco) who holds or takes a
   * position facing a way in holds it up close (holdClose): its fights start inside the gun's range.
   */
  private closeGunHolds(view: PolicyView, commands: readonly ActionCommand[]): ActionCommand[] {
    const range = this.options.weaponFullDamageRangeM;
    if (!range || view.side !== "defense") return commands.slice();
    if (view.spike.phase !== "carried" && view.spike.phase !== "dropped") return commands.slice();
    return commands.map((c) => {
      if ((c.kind !== "hold" && c.kind !== "move") || !c.aimZone) return c;
      const tm = view.teammates.find((p) => String(p.id) === String(c.playerId) && p.alive);
      const r = range(String(tm?.weapon?.weaponId ?? ""));
      return r !== undefined && r <= CLOSE_GUN_MAX_RANGE_M ? { ...c, holdClose: true } : c;
    });
  }

  /**
   * Giving the site (tuning.siteGiveMinWinChance; formula on the tuning key). Off → unchanged.
   * The defenders on a given site — and anyone ordered onto it — fall back to the first zone off
   * that site's side on the way to spawn, facing the site: the plant goes down, the retake comes.
   */
  private commitSiteGive(view: PolicyView, plan: StandingPlan, commands: readonly ActionCommand[]): ActionCommand[] {
    const min = this.tuning.siteGiveMinWinChance ?? 0;
    if (min <= 0 || view.side !== "defense") return commands.slice();
    const phase = view.spike.phase;
    if (phase !== "carried" && phase !== "dropped") return commands.slice();
    const sites = this.siteZones();
    const alive = view.teammates.filter((p) => p.alive);
    const sideOfPlayer = (p: PolicyView["teammates"][number]) => this.sideOf(this.spatial.nearestZone({ x: p.position.x, y: p.position.y }), sites);
    const given = plan.given ??= new Map<string, ZoneId>();
    for (const [site, zone] of sites) {
      if (given.has(site)) continue;
      const ev = plan.evidence[site];
      const a = ev ? ev.seen : 0;
      const onSite = alive.filter((p) => sideOfPlayer(p) === site);
      const d = onSite.length;
      if (a < 2 || d === 0) continue;
      const pHold = lanchesterWinChance(d, a, 1 / Math.max(1e-6, this.tuning.postPlantHolderEdge));
      if (pHold >= min) continue;
      const path = this.spatial.findPath(zone, SAVE_FALLBACK_ZONE as ZoneId, "run")?.path ?? [];
      const fall = path.find((z, i) => i > 0 && this.sideOf(z, sites) !== site) ?? path[Math.min(2, path.length - 1)];
      if (!fall) continue;
      given.set(site, fall);
      plan.revisions.push({ atMs: view.timeRemainingMs, from: plan.strategy, to: `give ${site}`, reason: `${d}v${a} on ${site}: hold chance ${pHold.toFixed(2)} < ${min} — fall back and retake` });
    }
    if (given.size === 0) return commands.slice();
    return commands.map((c) => {
      if (c.kind === "useAbility") return c;
      const tm = alive.find((p) => String(p.id) === String(c.playerId));
      if (!tm) return c;
      const here = sideOfPlayer(tm);
      const there = c.targetZone ? this.sideOf(c.targetZone, sites) : null;
      const site = here && given.has(here) ? here : there && given.has(there) ? there : null;
      if (!site) return c;
      const prof = profileFor(tm.id, this.profiles);
      const ev = plan.evidence[site];
      const a = ev ? ev.seen : 0;
      const d = alive.filter((p) => sideOfPlayer(p) === site).length;
      if (here === site && prof.aggression >= HERO_AGGRESSION && lanchesterWinChance(d, a, 1 / Math.max(1e-6, this.tuning.postPlantHolderEdge)) >= this.tuning.heroMinWinChance) return c;
      const fall = given.get(site)!;
      const pz = this.spatial.nearestZone({ x: tm.position.x, y: tm.position.y });
      const aim = sites.get(site);
      return pz === fall
        ? { playerId: c.playerId, kind: "hold", ...(aim ? { aimZone: aim } : {}), executeAtMs: 0, sourceActionId: "site-give:hold" }
        : { playerId: c.playerId, kind: "move", targetZone: fall, ...(aim ? { aimZone: aim } : {}), moveMode: "run", executeAtMs: 0, sourceActionId: "site-give:fall-back" };
    });
  }

  private commitDefenseHold(view: PolicyView, strategy: TeamStrategy, commands: readonly ActionCommand[]): ActionCommand[] {
    // Holding strategies only; aggroPush is an intentional push and is left to the draw.
    const holdStrategies = strategy === "defaultHold" || strategy === "stackA" || strategy === "stackB" || strategy === "stackC";
    if (view.side !== "defense" || !holdStrategies) return commands.slice();
    const phase = view.spike.phase;
    if (phase !== "carried" && phase !== "dropped") return commands.slice(); // pre-plant only
    return commands.map((c) => {
      // Hold the angle: move/save/peek off the anchor all trade away the pre-aim edge, and under
      // the peeker-advantage calibration a peeking defender becomes the worse-positioned mover, so
      // convert them to a hold. Ability use is kept. `aimZone` faces the defender at the entry choke
      // for the pre-aim first-contact edge (a targetZone would face them at their own zone).
      if (c.kind !== "move" && c.kind !== "save" && c.kind !== "peek") return c;
      const tm = view.teammates.find((p) => String(p.id) === String(c.playerId) && p.alive);
      if (!tm) return c;
      const anchor = this.spatial.nearestZone({ x: tm.position.x, y: tm.position.y });
      const aimZone = this.aimOf(anchor);
      return { playerId: c.playerId, kind: "hold", ...(aimZone ? { aimZone } : {}), executeAtMs: 0, sourceActionId: "defense-hold" };
    });
  }

  // ---- reading the noise (defense) ----------------------------------------------------------

  /** Site key ("A", "B", …) → its plantable zone. */
  private siteZones(): ReadonlyMap<string, ZoneId> {
    const m = new Map<string, ZoneId>();
    for (const z of this.plantableSites()) {
      const letter = siteLetter(this.spatial, z);
      if (letter && !m.has(letter)) m.set(letter, z);
    }
    return m;
  }

  /** Which site's side of the map a zone belongs to ("a-main" → A; a mid zone that leads to one site → that site), or null. */
  private sideOf(zone: ZoneId, sites: ReadonlyMap<string, ZoneId>): string | null {
    const m = /^([a-z])-/.exec(String(zone));
    const key = m ? m[1]!.toUpperCase() : null;
    if (key && sites.has(key)) return key;
    // a zone whose name does not say (mid, bridges): the site it leads the attack to, from the map
    const led = this.options.tactics?.approachSide?.[String(zone)];
    return led && sites.has(led) ? led : null;
  }

  /**
   * What the defense has observed per site, in the recent window — the evidence the belief is
   * updated on (hit-belief.ts). Footsteps are instantaneous, so the count of distinct runners is
   * remembered for NOISE_WINDOW_MS (the most heard at once in that window): a run that stops, or
   * moves away, stops counting. Sightings count for SEEN_WINDOW_MS; shot and ability cues arrive
   * already windowed by the observation.
   */
  private gatherEvidence(view: PolicyView, plan: StandingPlan, sites: ReadonlyMap<string, ZoneId>): Record<string, SiteEvidence> {
    const now = view.timeRemainingMs;
    const zoneAt = (v: Vector3) => this.spatial.nearestZone({ x: v.x, y: v.y });
    const runnersNow = new Map<string, number>();
    const contact = new Set<string>();
    const utility = new Set<string>();
    for (const e of view.observation.audibleEvents) {
      const side = this.sideOf(zoneAt(e.approxPosition), sites);
      if (!side) continue;
      // a landing off a drop is a body arriving there, as a running step is
      // a link sound (teleporter / rope / zipline) is a body using it (MS-09)
      if (e.kind === "footstep" || e.kind === "landing" || e.kind === "traversal") runnersNow.set(side, (runnersNow.get(side) ?? 0) + 1);
      else if (e.kind === "gunfire") contact.add(side);
      else if (e.kind === "abilityCast") utility.add(side);
    }
    for (const [site, count] of runnersNow) plan.heard.push({ atMs: now, site, count });
    plan.heard = plan.heard.filter((h) => h.atMs - now <= NOISE_WINDOW_MS);
    const seen = new Map<string, Set<string>>();
    for (const e of view.observation.visibleEnemies) {
      if (!e.currentlyVisible && Math.abs(e.lastSeenAtMs - view.observation.timestampMs) > SEEN_WINDOW_MS) continue;
      const side = this.sideOf(zoneAt(e.lastSeenPosition), sites);
      if (!side) continue;
      (seen.get(side) ?? seen.set(side, new Set()).get(side)!).add(String(e.playerId));
    }
    const out: Record<string, SiteEvidence> = {};
    for (const site of sites.keys()) {
      const runners = plan.heard.reduce((m, h) => (h.site === site ? Math.max(m, h.count) : m), 0);
      const seenCount = seen.get(site)?.size ?? 0;
      out[site] = { runners, seen: seenCount, contact: seenCount > 0 || contact.has(site), utility: utility.has(site) };
      if (!plan.shownSite && Math.max(runners, seenCount) >= 2) plan.shownSite = site;
    }
    return out;
  }

  /**
   * The defense's belief about what the attack is doing right now (hit-belief.ts), from this
   * round's evidence and the cross-round read of the opponent:
   *   π  where they attack           ← OpponentRead.attackSite
   *   φ  how often they fake         ← OpponentRead.fakeRate (base rate with no data), scaled by
   *      how feasible a fake still is: a show needs clock left to cross the map and plant —
   *      feasibility = clamp((clock − T) / T, 0, 1), T = site-to-site run + plant
   *   τ  how sharply evidence is weighed ← ½ + mean decisionMaking of the living defenders
   */
  private readNoise(view: PolicyView, evidence: Readonly<Record<string, SiteEvidence>>, sites: ReadonlyMap<string, ZoneId>): HitBelief {
    const alive = view.teammates.filter((p) => p.alive);
    const read = this.opponentRead;
    const attackPrior: Record<string, number> = {};
    if (read) for (const [k, v] of Object.entries(read.attackSite.probability)) if (sites.has(k)) attackPrior[k] = v;
    const zones = [...sites.values()];
    let cross = 0;
    for (const a of zones) for (const b of zones) if (a !== b) { const t = this.legMs(a, b); if (Number.isFinite(t)) cross = Math.max(cross, t); }
    const need = cross + PLANT_DURATION_MS;
    const feasibility = need > 0 ? Math.min(1, Math.max(0, (view.timeRemainingMs - need) / need)) : 1;
    const dm = alive.length > 0 ? alive.reduce((sum, p) => sum + profileFor(p.id, this.profiles).decisionMaking, 0) / alive.length : 0.5;
    return updateHitBelief({
      sites: [...sites.keys()],
      evidence,
      enemiesAlive: view.knownEnemyAliveCount ?? 5,
      attackPrior,
      fakeRate: read?.fakeRate?.rate ?? BASE_FAKE_RATE,
      fakeFeasibility: feasibility,
      utilityInPlay: view.teammates.some((p) => p.abilities.basic.length > 0 || p.abilities.signature !== null),
      sharpness: 0.5 + dm,
    });
  }

  /**
   * DEFENSE pre-plant: respond to the read in proportion to the belief. The site with the highest
   * hit belief gets round(P(hit) × available) of the players who are not already posted on it,
   * nearest first (hit-belief.ts rotationCount): a moderate belief sends the rotator as support and
   * leaves the far anchors; a near-certain one sends everyone; a show belief — however loud the
   * noise — sends nobody, because the mass is on show(s), not hit(s). The clock is in the belief:
   * late in the round a fake is no longer feasible, so the same noise reads as a hit.
   *
   * A rotator joins the site as a holder while it is still held (a teammate on it, no enemy seen
   * on it); once it has fallen it stops on its retake approach instead (retakeApproach) — it does
   * not run onto a taken site alone — and is in position when the retake is called. It runs when
   * the hit is likelier than not or the site is in contact (time decides), and walks otherwise
   * where the attack could hear it. Stood down, it goes back to its post.
   *
   * More is sent at once; less only after PLAN_COMMIT_MS (footsteps blink — a rotation does not).
   * Every change is recorded on the plan with what it rested on.
   */
  private decideDefenseRotation(view: PolicyView, plan: StandingPlan): void {
    const phase = view.spike.phase;
    if (view.side !== "defense" || (phase !== "carried" && phase !== "dropped")) return;
    const sites = this.siteZones();
    const alive = view.teammates.filter((p) => p.alive);
    if (sites.size === 0 || alive.length === 0) return;
    const zoneOf = (p: PolicyView["teammates"][number]) => this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
    for (const p of view.teammates) if (!plan.home.has(String(p.id))) plan.home.set(String(p.id), zoneOf(p));

    const evidence = this.gatherEvidence(view, plan, sites);
    const belief = this.readNoise(view, evidence, sites);
    plan.belief = belief;
    plan.evidence = evidence;
    const site = belief.likeliest!;
    const siteZone = sites.get(site)!;
    const pHit = belief.hit[site] ?? 0;
    const available = alive
      .filter((p) => this.sideOf(plan.home.get(String(p.id)) ?? zoneOf(p), sites) !== site)
      .map((p) => ({ p, id: String(p.id), ms: this.legMs(zoneOf(p), siteZone) }))
      .filter((a) => Number.isFinite(a.ms));
    let want = rotationCount(pHit, available.length);
    const now = view.timeRemainingMs;
    const current = plan.rotation;
    const currentAlive = current.ids.filter((id) => alive.some((p) => String(p.id) === id));
    // Standing a rotation down (or swinging it to another site) waits out the commit window.
    const reducing = current.site !== null && (current.site !== site || want < currentAlive.length);
    if (reducing && current.changedAtMs - now < PLAN_COMMIT_MS) return;
    if (current.site !== site) current.ids = [];
    const keep = (id: string) => (current.ids.includes(id) ? 0 : 1);
    const chosen = available
      .sort((a, b) => keep(a.id) - keep(b.id) || a.ms - b.ms || (a.id < b.id ? -1 : 1))
      .slice(0, want)
      .map((a) => a.id);
    want = chosen.length;
    const before = current.site === null ? 0 : currentAlive.length;
    if ((want > 0 ? site : null) !== current.site || want !== before) {
      const e = evidence[site] ?? NO_EVIDENCE;
      const bodies = Math.max(e.runners, e.seen);
      const what = `${bodies} ${e.seen >= e.runners && e.seen > 0 ? "seen" : `runner${bodies === 1 ? "" : "s"} heard`} on ${site}`;
      const elsewhere = [...sites.keys()].filter((k) => k !== site)
        .map((k) => { const o = evidence[k] ?? NO_EVIDENCE; return o.contact ? `contact on ${k}` : Math.max(o.runners, o.seen) > 0 ? `${Math.max(o.runners, o.seen)} on ${k}` : `no contact on ${k}`; }).join(", ");
      const odds = `P(hit ${site}) ${pHit.toFixed(2)}, fake ${belief.fake.toFixed(2)}`;
      const call = want === 0 ? "hold" : want >= available.length ? `stack ${site} ×${want}` : `support ${site} ×${want}`;
      const stackCall = (site === "A" ? "stackA" : site === "B" ? "stackB" : site === "C" ? "stackC" : plan.strategy) as TeamStrategy;
      const next = want > 0 ? stackCall : plan.opening;
      plan.revisions.push({
        atMs: now, from: plan.strategy, to: call,
        reason: `${what}${e.contact ? " with contact" : ""}${elsewhere ? `, ${elsewhere}` : ""} — ${odds} — ${want === 0 ? "stand down, hold" : `rotate ${want}`}`,
      });
      plan.rotations.push({ atMs: now, site: want > 0 ? site : null, count: want });
      plan.strategy = next;
      plan.decidedAtMs = now;
      plan.rotation = { site: want > 0 ? site : null, ids: chosen, changedAtMs: now };
      for (const id of chosen) plan.rotated.add(id);
    } else {
      current.ids = chosen;
    }
  }

  /**
   * ECO DEFENCE pre-stack (eco rounds only, pre-contact): a save-buy defence cannot win five spread
   * 1v1s against rifles — its one edge is a close crossfire where two or three cheap guns meet the
   * entry at once (the combat model's extra-gun penalty on the entering attacker), which is how the
   * ~7% eco steal happens in VCT. Before any contact it commits a stack onto the site the attack is
   * likeliest to hit (the cross-round read, else a deterministic guess by round), pulling defenders
   * off the other side but leaving one back for information. The existing rotation machinery
   * (commitDefenseRotation) then moves and holds them. The moment real evidence arrives,
   * decideDefenseRotation (run first) owns the call and this leaves the committed rotation alone.
   * Deterministic (no RNG). Full buys are untouched — their spread angles win their duels.
   */
  private decideEcoStack(view: PolicyView, plan: StandingPlan): void {
    if (!this.options.ecoDefenseStack || view.side !== "defense" || !isEco(view)) return;
    const phase = view.spike.phase;
    if (phase !== "carried" && phase !== "dropped") return;
    // Pre-contact only: once the belief rotation has committed a site, or anyone has seen an enemy,
    // the normal read owns the rotation.
    if (plan.rotation.site !== null || view.observation.visibleEnemies.length > 0) return;
    const sites = this.siteZones();
    if (sites.size === 0) return;
    const zoneOf = (p: PolicyView["teammates"][number]) => this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
    for (const p of view.teammates) if (!plan.home.has(String(p.id))) plan.home.set(String(p.id), zoneOf(p));
    const alive = view.teammates.filter((p) => p.alive);
    if (alive.length < 3) return; // too few left to both stack and keep a lurker
    const site = this.ecoStackSite(view, sites);
    const siteZone = sites.get(site)!;
    // Defenders whose home is NOT this site's side — the ones a stack pulls over, nearest first.
    const offSide = alive
      .map((p) => ({ id: String(p.id), home: plan.home.get(String(p.id)) ?? zoneOf(p) }))
      .filter((a) => this.sideOf(a.home, sites) !== site)
      .map((a) => ({ id: a.id, ms: this.legMs(a.home, siteZone) }))
      .filter((a) => Number.isFinite(a.ms))
      .sort((a, b) => a.ms - b.ms || (a.id < b.id ? -1 : 1));
    // Leave at least one back on the off side for information; pull up to ECO_STACK_PULL.
    const want = Math.min(ECO_STACK_PULL, Math.max(0, offSide.length - 1));
    if (want === 0) return;
    const chosen = offSide.slice(0, want).map((a) => a.id);
    const now = view.timeRemainingMs;
    plan.strategy = (site === "A" ? "stackA" : site === "B" ? "stackB" : site === "C" ? "stackC" : plan.strategy) as TeamStrategy;
    plan.rotation = { site, ids: chosen, changedAtMs: now };
    for (const id of chosen) plan.rotated.add(id);
    plan.rotations.push({ atMs: now, site, count: chosen.length });
    plan.revisions.push({ atMs: now, from: plan.opening, to: `eco stack ${site} ×${chosen.length + (alive.length - offSide.length)}`, reason: `eco defence — group a close crossfire on ${site} before contact (save buy cannot win spread 1v1s)` });
    plan.decidedAtMs = now;
  }

  /** The site an eco defence stacks before contact: the opponent's attack tendency, else alternating by round so it is not always A. */
  private ecoStackSite(view: PolicyView, sites: ReadonlyMap<string, ZoneId>): string {
    const keys = [...sites.keys()];
    const read = this.opponentRead;
    if (read) {
      let best: string | null = null, bestP = -1;
      const prob = read.attackSite.probability as Readonly<Record<string, number>>;
      for (const k of keys) { const p = prob[k] ?? 0; if (p > bestP) { bestP = p; best = k; } }
      // Only trust the read when it actually leans (a flat prior is no information).
      if (best !== null && bestP > (1 / keys.length) + 0.05) return best;
    }
    return keys[view.roundNumber % keys.length]!;
  }

  /**
   * The orders of the current rotation (decideDefenseRotation): rotators to the site, stood-down
   * rotators home. A rotator comes in by one of the site's entries (retakeApproach): the fastest
   * while the site is still held — it closes to that approach's staging zone and steps onto the
   * site from there — and the least-exposed once the site has fallen, where it waits in the
   * staging zone for the retake instead of running onto a taken site alone.
   */
  private commitDefenseRotation(view: PolicyView, plan: StandingPlan, commands: readonly ActionCommand[]): ActionCommand[] {
    const phase = view.spike.phase;
    if (view.side !== "defense" || (phase !== "carried" && phase !== "dropped") || plan.rotated.size === 0 || !plan.belief) return commands.slice();
    const sites = this.siteZones();
    const evidence = plan.evidence;
    const belief = plan.belief;
    const zoneOf = (p: PolicyView["teammates"][number]) => this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
    const rot = plan.rotation;
    const siteZone = rot.site ? sites.get(rot.site)! : null;
    const enemyOnSite = siteZone !== null && view.observation.visibleEnemies.some(
      (e) => e.currentlyVisible && this.spatial.nearestZone({ x: e.lastSeenPosition.x, y: e.lastSeenPosition.y }) === siteZone);
    const held = siteZone !== null && !enemyOnSite &&
      view.teammates.some((p) => p.alive && !rot.ids.includes(String(p.id)) && zoneOf(p) === siteZone);
    const urgent = rot.site !== null && ((belief.hit[rot.site] ?? 0) >= 0.5 || (evidence[rot.site]?.contact ?? false));
    return commands.map((c) => {
      const id = String(c.playerId);
      if (!plan.rotated.has(id) || c.kind === "useAbility") return c;
      const p = view.teammates.find((t) => String(t.id) === id && t.alive);
      if (!p) return c;
      const pz = zoneOf(p);
      if (siteZone && rot.ids.includes(id)) {
        // Held site: nobody is watching its entries, so the fastest approach (a zero budget makes
        // retakeApproach pick by time). Fallen site: the least-exposed one, as for a retake.
        const stage = this.retakeApproach(pz, siteZone, held ? 0 : Infinity, { avoid: this.enemyGround(plan) }).stage;
        const target = pz === siteZone || (held && pz === stage) ? siteZone : stage;
        const aim = target === siteZone ? this.aimOf(siteZone) ?? siteZone : siteZone;
        return target === pz
          ? { playerId: p.id, kind: "hold", aimZone: aim, executeAtMs: 0, sourceActionId: "rotate:hold" }
          : { playerId: p.id, kind: "move", targetZone: target, aimZone: aim, moveMode: this.paceFor(view, p, urgent ? "fast" : "quiet", Infinity), executeAtMs: 0, sourceActionId: "rotate:move" };
      }
      const home = plan.home.get(id);
      if (!home || home === pz) return c;
      const aim = this.aimOf(home);
      return { playerId: p.id, kind: "move", targetZone: home, ...(aim ? { aimZone: aim } : {}), moveMode: this.paceFor(view, p, "quiet", Infinity), executeAtMs: 0, sourceActionId: "rotate:return" };
    });
  }

  /**
   * DEFENSE pre-plant: the exit-kill chase — the third posture of the throw model (see `throws`).
   * The defense reads the same kill feed as the attack: once the attack's chance to still take a
   * site, A² / (A² + κ · D²), is below tuning.attackSaveMinWinChance, the round is won by standing
   * still — the attackers will save (commitAttackSave) and the clock does the rest. Leaving the
   * angle to run them down is exactly what a throw is: giving up a winning posture to go hunting.
   * So it follows the same proportional-hazards process as the post-plant throws,
   *     λ = max(floor, λ₀ · exp(β · z)),   z = (aggression − ½) − (discipline − ½) − (decisionMaking − ½)
   * per second of holding a won round with nobody in sight; p = 1 − e^(−λ·Δt) per decision. An
   * aggressive, undisciplined player chases early and often; a disciplined one lets them go. A
   * chaser runs toward the attackers' own ground as a mover onto a set-up saver, so the chase
   * costs kills of its own — and enough of them reopens the round (commitAttackSave lifts the save
   * when the man count is even again). Sticky for the round; the first chase is recorded on the plan.
   */
  private commitDefenseChase(view: PolicyView, plan: StandingPlan, commands: readonly ActionCommand[], rng: RandomSource): ActionCommand[] {
    const phase = view.spike.phase;
    if (view.side !== "defense" || (phase !== "carried" && phase !== "dropped")) return commands.slice();
    const alive = view.teammates.filter((p) => p.alive);
    const attackers = view.knownEnemyAliveCount;
    const quarry = ATTACK_FALLBACK_ZONE as ZoneId;
    if (alive.length === 0 || attackers == null || attackers <= 0 || !this.spatial.getZoneMeta(quarry)) return commands.slice();
    const t = this.tuning;
    const won = lanchesterWinChance(attackers, alive.length, t.postPlantHolderEdge) < t.attackSaveMinWinChance;
    const contact = view.observation.visibleEnemies.some((e) => e.currentlyVisible);
    if (won && !contact) {
      for (const p of alive) {
        const key = String(p.id);
        if (plan.chasers.has(key)) continue;
        const chance = throwChance(profileFor(p.id, this.profiles), DECISION_STEP_SEC, t, this.throwFloors?.get(key) ?? 0);
        if (rng.nextFloat() >= chance) continue;
        if (plan.chasers.size === 0) {
          plan.revisions.push({
            atMs: view.timeRemainingMs, from: plan.strategy, to: "aggroPush",
            reason: `attack is ${attackers}v${alive.length} down with nothing to play for — ${key} leaves the angle to chase the exit kill`,
          });
        }
        plan.chasers.add(key);
      }
    }
    if (plan.chasers.size === 0) return commands.slice();
    return commands.map((c) => {
      const p = alive.find((d) => String(d.id) === String(c.playerId));
      if (!p || !plan.chasers.has(String(p.id))) return c;
      const pz = this.spatial.nearestZone({ x: p.position.x, y: p.position.y });
      return pz === quarry || !this.spatial.isReachable(pz, quarry)
        ? { playerId: p.id, kind: "hold", executeAtMs: 0, sourceActionId: "throw:chase-hold" }
        : { playerId: p.id, kind: "move", targetZone: quarry, moveMode: "run", executeAtMs: 0, sourceActionId: "throw:chase" };
    });
  }

  /**
   * Symmetric to commitSpikeCarrier for the DEFENSE post-plant: without this, a defuse (7000ms
   * of continuous `defuse`) is interrupted every 500ms by the stochastic re-draw and never
   * completes, so defenders never retake and every plant detonates — making matches degenerate
   * (attack-sided, non-converging). The single alive defender nearest the plant commits to
   * retake: move (run) to the plant zone, then `defuse` and keep defusing while on it. Only the
   * chosen defender's command is overridden; no combat parameter is changed.
   */
  private commitDefuser(view: PolicyView, commands: readonly ActionCommand[], rng: RandomSource): ActionCommand[] {
    const out = commands.slice();
    const phase = view.spike.phase;
    if (phase !== "planted" && phase !== "defusing") { // new round / pre-plant
      this.retakeCommitted = this.saveCommitted = false;
      this.retakeUtilSpent = 0;
      this.throwers.clear();
      this.retakeStages.clear();
      this.saverHunters.clear();
    }
    if (view.side !== "defense" || (phase !== "planted" && phase !== "defusing")) return out;
    const pos = view.spike.position;
    if (!pos) return out;
    const plantZone = this.spatial.nearestZone({ x: pos.x, y: pos.y });

    const defenders = view.teammates.filter((p) => p.alive);
    const rt = this.retakeDecisionFor(view, pos, plantZone, defenders);
    let best: (typeof defenders)[number] | null = null;
    let bestMs = Infinity;
    for (const d of defenders) {
      const t = this.retakeTravelMs(view, d, plantZone);
      if (t < bestMs) {
        bestMs = t;
        best = d;
      }
    }
    if (!best) return out;

    // A called save sticks: one pick on the way out does not turn a lost round back into a retake
    // (the saver would re-peek 1v3 and die) — only an even-or-better man count reopens it.
    const attackersAlive = view.knownEnemyAliveCount;
    if (this.saveCommitted && attackersAlive != null && attackersAlive <= defenders.length) this.saveCommitted = false;
    // With every attacker dead the gunfight is already won: the defence goes for the defuse (or
    // loses to the detonation timer), it never flees. A round whose defuse can no longer finish in
    // time is lost to the spike, but it is NOT a save — there is nobody to flee from and no gear to
    // keep — so it must not be recorded as one (savedAtMs) or send the defenders off the site. Only
    // a round with a live attacker can be saved.
    if (attackersAlive !== 0 && (this.saveCommitted || !this.retakeOn(view, defenders, bestMs, rt.plan))) {
      if (!this.saveCommitted && this.retake && this.retake.decision.savedAtMs === null) this.retake.decision = { ...this.retake.decision, savedAtMs: view.timeRemainingMs };
      this.saveCommitted = true;
      return this.postPlantSave(view, plantZone, out);
    }

    const byId = new Map(out.map((c) => [String(c.playerId), c]));
    const set = (c: ActionCommand) => byId.set(String(c.playerId), c);

    // Coordinated retake: stage at the entry zones, then go in together (see retakeGo).
    if (!this.retakeCommitted && defenders.length > 1 && !this.retakeGo(view, defenders, plantZone)) {
      for (const d of defenders) {
        const dz = this.spatial.nearestZone({ x: d.position.x, y: d.position.y });
        const entry = this.retakeStageOf(view, d, plantZone);
        // Throw: runs onto the site alone instead of waiting for the group.
        if (dz !== plantZone && this.throws(d.id, rng)) {
          set({ playerId: d.id, kind: "move", targetZone: plantZone, moveMode: "run", executeAtMs: 0, sourceActionId: "throw:solo-retake" });
          continue;
        }
        set(dz === entry || dz === plantZone
          ? { playerId: d.id, kind: "hold", aimZone: plantZone, executeAtMs: 0, sourceActionId: "retake-stage:hold" }
          : { playerId: d.id, kind: "move", targetZone: entry, moveMode: "run", executeAtMs: 0, sourceActionId: "retake-stage:move" });
      }
      // Staging: scout / screen the site before the group commits (no flash yet — nobody is going in).
      return this.applyRetakeUtility(view, plantZone, best.id, [...byId.values()], false);
    }
    this.retakeCommitted = true;

    // Go: the nearest defender commits to the defuse; the rest swing onto the site with them.
    for (const d of defenders) {
      if (d === best) continue;
      const dz = this.spatial.nearestZone({ x: d.position.x, y: d.position.y });
      set(dz === plantZone
        ? { playerId: d.id, kind: "hold", executeAtMs: 0, sourceActionId: "retake-go:hold" }
        : { playerId: d.id, kind: "move", targetZone: plantZone, moveMode: "run", executeAtMs: 0, sourceActionId: "retake-go:move" });
    }
    const bz = this.spatial.nearestZone({ x: best.position.x, y: best.position.y });
    set(bz === plantZone
      ? { playerId: best.id, kind: "defuse", targetZone: plantZone, executeAtMs: 0, sourceActionId: "defuser-commit:defuse" }
      : { playerId: best.id, kind: "move", targetZone: plantZone, moveMode: "run", executeAtMs: 0, sourceActionId: "defuser-commit:move" });
    // Going in: flash the spike for the swing, plus scout / screen. The defuser (best) never casts.
    return this.applyRetakeUtility(view, plantZone, best.id, [...byId.values()], true);
  }

  /**
   * Overlay retake-supporting casts (retake-utility.ts) onto the retake commands, within a per-round
   * cap and only when abilities are on. The defuser is kept on its command; at least one other
   * retaker keeps swinging. Byte-identical with abilities off (no ability facts → nothing to cast).
   */
  private applyRetakeUtility(view: PolicyView, plantZone: ZoneId, defuserId: string, commands: ActionCommand[], going: boolean): ActionCommand[] {
    if (!this.options.abilityEffect) return commands;
    const cap = Math.min(RETAKE_UTIL_PER_TICK, RETAKE_UTIL_CAP - this.retakeUtilSpent);
    if (cap <= 0) return commands;
    const res = planRetakeUtility(view, this.spatial, plantZone, defuserId, commands, { going, effectOf: this.options.abilityEffect, cap });
    this.retakeUtilSpent += res.filter((c) => String(c.sourceActionId ?? "").startsWith("retake-util:")).length;
    return res;
  }

  /**
   * Fallback staging zone when no entry of the plant zone can be evaluated (retakeApproach): the
   * last zone before the plant on the defender's shortest route that the plant cannot see.
   */
  private retakeEntry(from: ZoneId, plantZone: ZoneId): ZoneId {
    if (from === plantZone) return plantZone;
    const path = this.spatial.findPath(from, plantZone, "run")?.path;
    if (!path || path.length < 2) return from;
    // Stage out of sight of the spike: the zone nearest the plant on this route with no line of
    // sight onto it (staging in the doorway just feeds the post-plant pre-aim). Fallback: the
    // defender's own zone if every zone on the route sees the plant.
    for (let i = path.length - 2; i >= 0; i--) {
      if (!this.spatial.hasLineOfSight(path[i]!, plantZone)) return path[i]!;
    }
    return from;
  }

  /** Run travel time between two zones (0 for the same zone, ∞ when unreachable). */
  private legMs(from: ZoneId, to: ZoneId): number {
    return from === to ? 0 : this.spatial.shortestTravelTimeMs(from, to, "run") ?? Infinity;
  }

  /** The entries of a zone: every zone with a direct edge onto it. */
  private entriesOf(zone: ZoneId): readonly ZoneId[] {
    const key = String(zone);
    let e = this.entryCache.get(key);
    if (!e) {
      e = this.spatial.allZones().filter((z) => z !== zone && this.spatial.findPath(z, zone, "run")?.path.length === 2);
      this.entryCache.set(key, e);
    }
    return e;
  }

  /**
   * A defender's retake approach — a minimal-exposure path. The attackers holding the spike watch
   * the sightlines out of the plant zone, pre-aimed and standing still; a retaker who crosses one
   * of those sightlines is seen first, mid-stride, by every gun on the site (the worst duel in the
   * engine: the holder's first-sight edge and the crossfire on the entrant). So the approach is
   * chosen like a threat-weighted route: for each entry E of the plant zone,
   *     exposure(E) = Σ time spent in zones the plant zone can see, on  from → E → plant
   *                   (with the map's point sight, pointSight: each zone's time weighted by the
   *                   share of it that sees the spike itself — so the plant spot decides which
   *                   way in is watched, and the team stacks one entry or splits by it)
   *     travel(E)   = time(from → E) + time(E → plant)
   * and the defender takes the entry with the least exposure among those that still leave a full
   * defuse plus the safety margin on the detonation timer (ties: the faster one); when no entry
   * fits the clock, the fastest. It stages at the last zone of that approach the plant cannot see.
   * Nothing here is map-specific — which entry is unwatched falls out of the map's sightlines.
   */
  retakeApproach(
    from: ZoneId, plantZone: ZoneId, timerMs: number,
    opts: { readonly avoid?: ReadonlySet<string>; readonly spike?: Vector3 | null; readonly only?: ZoneId | null } = {},
  ): { stage: ZoneId; entry: ZoneId; travelMs: number; exposedMs: number; fits?: boolean } {
    if (from === plantZone) return { stage: plantZone, entry: plantZone, travelMs: 0, exposedMs: 0 };
    const { avoid, spike, only } = opts;
    // Before the plant (`avoid` = the ground the attack holds first): an approach that comes in
    // through that ground is taken only when the site has no other way in.
    if (avoid && avoid.size > 0) {
      const clean = this.approachAmong(from, plantZone, timerMs, (entry) => (avoid.has(String(entry)) && entry !== from ? null : this.routeAround(from, entry, avoid)), spike ?? null, only ?? null);
      if (clean) return clean;
    }
    const best = this.approachAmong(from, plantZone, timerMs, (entry) => (from === entry ? [from] : this.spatial.findPath(from, entry, "run")?.path ?? null), spike ?? null, only ?? null);
    if (best) return best;
    if (only) return this.retakeApproach(from, plantZone, timerMs, { ...(avoid ? { avoid } : {}), spike: spike ?? null }); // that entry is no approach from here
    return { stage: this.retakeEntry(from, plantZone), entry: from, travelMs: this.legMs(from, plantZone), exposedMs: 0 };
  }

  /** The fastest zone route from `from` to `to` that enters none of `avoid` (the two ends excepted), or null. */
  private routeAround(from: ZoneId, to: ZoneId, avoid: ReadonlySet<string>): ZoneId[] | null {
    if (from === to) return [from];
    const dist = new Map<string, number>([[String(to), 0]]);
    const next = new Map<string, ZoneId>();
    const open: ZoneId[] = [to];
    // backwards from the goal over "zones with a direct edge onto this one" — all the query gives
    while (open.length > 0) {
      open.sort((p, q) => dist.get(String(p))! - dist.get(String(q))!);
      const v = open.shift()!;
      if (v === from) break;
      for (const u of this.entriesOf(v)) {
        if (u !== from && avoid.has(String(u))) continue;
        const d = dist.get(String(v))! + this.legMs(u, v);
        if (d < (dist.get(String(u)) ?? Infinity)) { dist.set(String(u), d); next.set(String(u), v); if (!open.includes(u)) open.push(u); }
      }
    }
    if (!next.has(String(from))) return null;
    const route: ZoneId[] = [from];
    while (route[route.length - 1] !== to) route.push(next.get(String(route[route.length - 1]))!);
    return route;
  }

  private approachAmong(
    from: ZoneId, plantZone: ZoneId, timerMs: number, routeTo: (entry: ZoneId) => readonly ZoneId[] | null,
    spike: Vector3 | null, only: ZoneId | null,
  ): { stage: ZoneId; entry: ZoneId; travelMs: number; exposedMs: number; fits: boolean } | null {
    // With the spike's exact position: a zone counts by the share of it that sees the spike (the
    // plant spot decides which ways in are watched); else by whole-zone line of sight.
    const ps = this.options.pointSight;
    const seen = spike && ps
      ? (z: ZoneId): number => (z === plantZone ? 1 : ps(String(z), spike))
      : (z: ZoneId): number => (this.spatial.hasLineOfSight(plantZone, z) || this.spatial.hasLineOfSight(z, plantZone) ? 1 : 0);
    let best: { stage: ZoneId; entry: ZoneId; travelMs: number; exposedMs: number; fits: boolean } | null = null;
    for (const entry of this.entriesOf(plantZone)) {
      if (only && entry !== only) continue; // the team's retake plan sends it through this entry
      const route = routeTo(entry);
      if (!route || route.includes(plantZone)) continue; // through the plant is not an approach to it
      const { travelMs, exposedMs } = this.routeCost([...route, plantZone], seen);
      if (!Number.isFinite(travelMs)) continue;
      const fits = travelMs + DEFUSE_DURATION_MS + RETAKE_TIME_MARGIN_MS <= timerMs;
      let stage = from;
      for (let i = route.length - 1; i >= 0; i--) if (seen(route[i]!) === 0) { stage = route[i]!; break; }
      const better = !best
        || (fits !== best.fits ? fits
          : fits ? exposedMs < best.exposedMs || (exposedMs === best.exposedMs && travelMs < best.travelMs)
          : travelMs < best.travelMs);
      if (better) best = { stage, entry, travelMs, exposedMs, fits };
    }
    return best;
  }

  /**
   * Time a defender still needs to reach the spike: along its own approach (to the staging zone,
   * then onto the plant), or straight there when that is now shorter.
   */
  private retakeTravelMs(view: PolicyView, d: PolicyView["teammates"][number], plantZone: ZoneId): number {
    const dz = this.spatial.nearestZone({ x: d.position.x, y: d.position.y });
    if (dz === plantZone) return 0;
    const stage = this.retakeStageOf(view, d, plantZone);
    return Math.min(this.legMs(dz, plantZone), this.legMs(dz, stage) + this.legMs(stage, plantZone));
  }

  /** The staging zone of a defender's retake approach, chosen once when the retake is called. */
  private retakeStageOf(view: PolicyView, d: PolicyView["teammates"][number], plantZone: ZoneId): ZoneId {
    const key = String(d.id);
    let stage = this.retakeStages.get(key);
    if (!stage) {
      const dz = this.spatial.nearestZone({ x: d.position.x, y: d.position.y });
      const a = this.retakeApproach(dz, plantZone, view.spike.detonationInMs ?? Infinity, { spike: view.spike.position, only: this.retake?.assigned.get(key) ?? null });
      stage = a.stage;
      if (this.retake && this.retake.contextId === view.contextId) {
        this.retake.decision = { ...this.retake.decision, entries: { ...this.retake.decision.entries, [key]: String(a.entry) } };
      }
      this.retakeStages.set(key, stage);
    }
    return stage;
  }

  /**
   * Retake trigger. The old policy sent the nearest defender in alone the instant the spike went
   * down, so retakes trickled in one at a time into attackers holding pre-aimed angles (post-plant
   * duels: attack 83%, a 1v3 post-plant still went to the attack 63%). Real retakes group first.
   * Go when every alive defender is staged (on its entry or the plant zone), or when waiting any
   * longer would leave too little time: the slowest *reachable* defender's travel + a full defuse +
   * a safety margin has reached the detonation timer.
   */
  private retakeGo(view: PolicyView, defenders: ReadonlyArray<PolicyView["teammates"][number]>, plantZone: ZoneId): boolean {
    const timer = view.spike.detonationInMs ?? Infinity;
    let allStaged = true;
    let slowest = 0;
    for (const d of defenders) {
      const dz = this.spatial.nearestZone({ x: d.position.x, y: d.position.y });
      if (dz !== plantZone && dz !== this.retakeStageOf(view, d, plantZone)) allStaged = false;
      const t = this.retakeTravelMs(view, d, plantZone);
      if (t + DEFUSE_DURATION_MS <= timer) slowest = Math.max(slowest, t);
    }
    return allStaged || slowest + DEFUSE_DURATION_MS + RETAKE_TIME_MARGIN_MS >= timer;
  }

  /**
   * Post-plant retake viability. Without it the defense ALWAYS retakes, so a plant ends only in a
   * defuse or an attack elimination and never detonates (real Ascent: 8.2% of rounds). The defense
   * gives up the retake when either
   *  - the defuse cannot finish in time: travel to the spike + a full defuse > detonation timer, or
   *  - the fight is not worth taking. Lanchester's square law (aimed fire: fighting strength ∝ N²)
   *    gives the retake's win chance
   *        P(retake) = D² / (D² + κ · A²)      D defenders, A attackers alive, κ = holder edge
   *    and the team saves when P(retake) < tuning.retakeMinWinChance. With κ = 1 and a 0.15 threshold:
   *    1v2 0.20 retake · 2v4 0.20 retake · 2v5 0.14 save · 1v3 0.10 save · 1v4 0.06 save.
   *    A hero-play profile (aggression ≥ HERO_AGGRESSION) accepts worse odds as the last man.
   *    A team/player minimum throw rate (setThrowFloors) floors λ.
   * Deterministic (no RNG draw). The call is sticky for the round (see commitDefuser).
   */
  /**
   * Whether the defence plays the retake, by its plan (RetakePlan.save): "never" gives up only a
   * defuse that can no longer finish; thresholds give up when the known attackers outnumber the
   * defenders by more than `maxManDeficit`, or less than `minSpareMs` is left after the defuser's
   * travel and a full defuse; "auto" is the Lanchester rule (retakeViable).
   */
  private retakeOn(view: PolicyView, defenders: ReadonlyArray<PolicyView["teammates"][number]>, defuserTravelMs: number, plan: Partial<RetakePlan>): boolean {
    const save = plan.save;
    if (save === undefined || save === "auto") return this.retakeViable(view, defenders, defuserTravelMs);
    const timer = view.spike.detonationInMs;
    const spare = timer == null ? Infinity : timer - defuserTravelMs - DEFUSE_DURATION_MS;
    if (spare < 0) return false;
    if (save === "never") return true;
    const deficit = (view.knownEnemyAliveCount ?? 0) - defenders.length;
    if (save.maxManDeficit !== undefined && deficit > save.maxManDeficit) return false;
    if (save.minSpareMs !== undefined && spare < save.minSpareMs) return false;
    return true;
  }

  /**
   * The defence's retake plan for the spot the spike lies on (RetakePlan; manager first, then the
   * IGL's call), decided at the plant for the defenders alive then:
   *   entry     the manager's entry → every retaker through it (where it is an approach from them)
   *   approach  "stack": every retaker through the one entry with the least summed cost;
   *             "split": the two cheapest entries, each retaker to the one it is relatively
   *             nearer (sorted by cost difference, half and half); "auto": each its own
   *             least-watched approach that fits the clock (retakeApproach).
   *   cost(d, E) = ordered as retakeApproach orders approaches: fits the clock, then time exposed
   *             to the spike's sight, then travel time.
   */
  private retakeDecisionFor(view: PolicyView, pos: Vector3, plantZone: ZoneId, defenders: ReadonlyArray<PolicyView["teammates"][number]>): { plan: Partial<RetakePlan> } {
    const ctx = view.contextId;
    const spot = this.spotOf(pos, plantZone);
    const key = `${spot?.id ?? ""}|${Math.round(pos.x)},${Math.round(pos.y)}`;
    if (this.retake && this.retake.contextId === ctx && this.retake.key === key) return { plan: this.retake.plan };
    const plan = (this.options.plantTactics ? planForSpot<RetakePlan>(this.retakePlans, spot) : null) ?? {};
    const assigned = new Map<string, ZoneId | null>();
    const entries = this.entriesOf(plantZone);
    const timer = view.spike.detonationInMs ?? Infinity;
    const cost = (d: (typeof defenders)[number], e: ZoneId): number => {
      const dz = this.spatial.nearestZone({ x: d.position.x, y: d.position.y });
      const a = this.retakeApproach(dz, plantZone, timer, { spike: pos, only: e });
      if (a.entry !== e && dz !== plantZone) return Infinity; // not an approach from here
      return (a.fits === false ? 1e12 : 0) + a.exposedMs * 1e5 + a.travelMs;
    };
    const forced = plan.entry && entries.some((e) => String(e) === plan.entry) ? (plan.entry as ZoneId) : null;
    if (forced) for (const d of defenders) assigned.set(String(d.id), forced);
    else if ((plan.approach === "stack" || plan.approach === "split") && defenders.length > 0) {
      const table = defenders.map((d) => entries.map((e) => cost(d, e)));
      const total = entries.map((_, j) => table.reduce((a, row) => a + row[j]!, 0));
      const ranked = entries.map((_, j) => j).filter((j) => Number.isFinite(total[j]!)).sort((a, b) => total[a]! - total[b]!);
      if (ranked.length > 0 && plan.approach === "stack") for (const d of defenders) assigned.set(String(d.id), entries[ranked[0]!]!);
      if (ranked.length > 0 && plan.approach === "split") {
        const [j1, j2 = ranked[0]!] = ranked;
        const order = defenders.map((d, i) => ({ d, diff: table[i]![j1!]! - table[i]![j2]! })).sort((a, b) => a.diff - b.diff || (String(a.d.id) < String(b.d.id) ? -1 : 1));
        order.forEach((o, i) => assigned.set(String(o.d.id), entries[i < Math.ceil(order.length / 2) ? j1! : j2]!));
      }
    }
    this.retake = {
      contextId: ctx, key, plan, assigned,
      decision: { spot, approach: plan.approach ?? "auto", entries: {}, save: plan.save ?? "auto", savedAtMs: null, byManager: Object.keys(plan) },
    };
    if (assigned.size > 0) this.retakeStages.clear(); // staging follows the plan
    return { plan };
  }

  private retakeViable(view: PolicyView, defenders: ReadonlyArray<PolicyView["teammates"][number]>, defuserTravelMs: number): boolean {
    const timer = view.spike.detonationInMs;
    if (timer != null && defuserTravelMs + DEFUSE_DURATION_MS > timer) return false;
    const attackers = view.knownEnemyAliveCount;
    if (attackers == null || attackers <= 0) return true;
    const hero = defenders.length === 1 && profileFor(defenders[0]!.id, this.profiles).aggression >= HERO_AGGRESSION;
    const t = this.tuning;
    const kappa = t.postPlantHolderEdge * this.retakeHolderEdgeScale(view);
    return lanchesterWinChance(defenders.length, attackers, kappa) >= (hero ? t.heroMinWinChance : t.retakeMinWinChance);
  }

  /**
   * Map-aware retake (options.mapAwareRetake): the holder-edge multiplier for the save↔retake
   * decision, from the planted site's retake openness. 1 without the flag or without pointSight, so
   * the default decision is unchanged. Strengthen-open-only: an OPEN plant (openness above the neutral
   * reference) lowers the edge (κ < base → more of those retakes are played); a covered plant clamps
   * to 1 (unchanged).
   */
  private retakeHolderEdgeScale(view: PolicyView): number {
    if (!this.options.mapAwareRetake || !view.spike.position) return 1;
    const pz = this.spatial.nearestZone({ x: view.spike.position.x, y: view.spike.position.y });
    const open = this.retakeOpenness(pz, view.spike.position);
    const g = 1 + MAP_AWARE_RETAKE_KAPPA_GAIN * (MAP_AWARE_RETAKE_OPENNESS_REF - open);
    return Math.max(MAP_AWARE_RETAKE_KAPPA_MIN, Math.min(MAP_AWARE_RETAKE_KAPPA_MAX, g));
  }

  private readonly retakeOpennessCache = new Map<string, number>();
  /**
   * How OPEN a planted site's retake is onto the spike, in [0,1]: the mean, over the site's
   * defender-side retake entries, of the share of each entry's standing points with a line onto the
   * planted spike (pointSight). A covered plant no retake entry sees scores ~0; a wide-open front ~1.
   * A geometric property of the map, read from the sight table and cached per plant zone + spot (no
   * per-tick recompute). Falls back to the neutral reference without pointSight.
   */
  private retakeOpenness(plantZone: ZoneId, spike: Vector3): number {
    const key = `${plantZone}|${Math.round(spike.x)},${Math.round(spike.y)}`;
    const hit = this.retakeOpennessCache.get(key);
    if (hit !== undefined) return hit;
    let open = MAP_AWARE_RETAKE_OPENNESS_REF;
    const ps = this.options.pointSight;
    if (ps) {
      const onAttackGround = new Set((this.options.tactics?.attackerGround ?? []).map(String));
      const entries = this.entriesOf(plantZone).filter(
        (e) => e !== plantZone && String(e) !== ATTACK_FALLBACK_ZONE && !onAttackGround.has(String(e)),
      );
      let sum = 0, n = 0;
      for (const e of entries) { sum += ps(String(e), spike); n++; }
      if (n > 0) open = sum / n;
    }
    this.retakeOpennessCache.set(key, open);
    return open;
  }

  /**
   * Save after a lost post-plant: every alive defender breaks line of sight with the spike instead
   * of feeding the retake — it hides in the nearest zone the plant cannot see, reached without
   * crossing the plant (falling back to the defender spawn), and holds there. Running the whole
   * map to spawn under 4 attackers' sightlines just gets the saver hunted. The attackers may still
   * find them; otherwise the spike detonates.
   */
  private postPlantSave(view: PolicyView, plantZone: ZoneId, commands: readonly ActionCommand[]): ActionCommand[] {
    const byId = new Map(commands.map((c) => [String(c.playerId), c]));
    for (const d of view.teammates) {
      if (!d.alive) continue;
      const dz = this.spatial.nearestZone({ x: d.position.x, y: d.position.y });
      const hide = this.saveZone(dz, plantZone);
      const command: ActionCommand = hide === dz
        ? { playerId: d.id, kind: "hold", executeAtMs: 0, sourceActionId: "postplant-save:hold" }
        : { playerId: d.id, kind: "move", targetZone: hide, moveMode: "run", executeAtMs: 0, sourceActionId: "postplant-save:move" };
      byId.set(String(d.id), command);
    }
    return [...byId.values()];
  }

  /** Where a saving defender hides: nearest zone out of the plant's sight, on a route avoiding it. */
  private saveZone(from: ZoneId, plantZone: ZoneId): ZoneId {
    const hidden = (z: ZoneId) => z !== plantZone && !this.spatial.hasLineOfSight(z, plantZone);
    if (hidden(from)) return from;
    let best: ZoneId | null = null;
    let bestMs = Infinity;
    for (const z of this.spatial.allZones()) {
      if (!hidden(z)) continue;
      const route = this.spatial.findPath(from, z, "run");
      if (!route || route.path.includes(plantZone)) continue;
      if (route.timeMs < bestMs) {
        bestMs = route.timeMs;
        best = z;
      }
    }
    if (best) return best;
    const spawn = SAVE_FALLBACK_ZONE as ZoneId;
    return this.spatial.getZoneMeta(spawn) && this.spatial.isReachable(from, spawn) ? spawn : from;
  }

  /** Nearest plantable site to a zone by run travel time (falls back to the first plantable site). */
  private nearestPlantableSite(from: ZoneId): ZoneId | null {
    const plantable = this.spatial.zonesByType("site").filter((z) => this.spatial.isPlantableZone(z));
    let best: ZoneId | null = null;
    let bestMs = Infinity;
    for (const z of plantable) {
      const t = this.spatial.shortestTravelTimeMs(from, z, "run");
      if (t !== null && t < bestMs) {
        bestMs = t;
        best = z;
      }
    }
    return best ?? plantable[0] ?? null;
  }

  private candidates(view: PolicyView): GenerationResult {
    const belief = buildTeamBelief(view.observation, this.spatial, {
      knownEnemyAliveCount: view.knownEnemyAliveCount,
    });
    const team = synthContextFromView(view);
    return generateActions({
      team,
      spatial: this.spatial,
      enemyPressure: (z) => enemyPressureOnZone(belief, z),
      ...(this.options.economy ? { economy: this.options.economy } : {}),
    });
  }

  decide(view: PolicyView, rng: RandomSource): PolicyDecision {
    return this.decideWithTrace(view, rng).decision;
  }

  decideWithTrace(rawView: PolicyView, rng: RandomSource): { decision: PolicyDecision; trace: TeamRoundTrace } {
    const { view, iglId } = this.informed(rawView);
    const generation = this.candidates(view);
    // The plan persists across decisions: the opening call is made ONCE per round (not re-drawn
    // every 500ms) and then only changes when new information justifies it (reconsider).
    const plan = this.currentPlan(view, rng);
    if (plan.scout) observeScout(plan.scout, view, this.spatial);
    this.updateMid(view, plan, rng);
    this.midOpen = view.side === "attack" && !!plan.mid && !plan.mid.abandoned && this.midOwn(plan) >= DEFAULT_MID_CONTROL_TUNING.holdThreshold;
    const opening = plan.opening;
    const recon = this.revisePlan(view, plan, rng);
    // A coach order (timeout) forces the strategy, overriding the IGL's own call.
    const ordered = this.order?.strategy;
    // The defense reads the noise and sets its rotation before the call is announced (a coach's
    // forced call is not second-guessed).
    if (!ordered) { this.decideDefenseRotation(view, plan); this.decideEcoStack(view, plan); }
    // A round called lost is saved, unless the coach has ordered a strategy for it.
    const saveOrders = ordered ? null : this.commitAttackSave(view, plan);
    const strategy = ordered ?? plan.strategy;
    const reconReason = ordered ? `order: forced ${ordered}` : recon.reason;
    const reconChanged = ordered ? ordered !== opening : plan.strategy !== opening;
    const roles = this.applyRoleOrder(assignRoles(view, strategy, this.profiles, rng, this.tuning.lurkSelectWeight));
    const roleOf = new Map(roles.map((r) => [String(r.playerId), r.role]));
    this.lastRoles = new Map(roleOf);

    const alive = view.teammates.filter((p) => p.alive);
    const choices: Array<{ choice: PlayerChoice; entry: TeamworkEntry }> = [];
    for (const p of alive) {
      const role = roleOf.get(String(p.id)) ?? "support";
      const profile = profileFor(p.id, this.profiles);
      const drawn = choosePlayerCommand(String(p.id), role, strategy, generation.feasible, profile, rng);
      // A move the player drew for themselves: an impatient player (aggression > 0.6) takes speed
      // over stealth; anyone else runs only where nobody is in a position to hear it.
      const choice = drawn.command.kind === "move"
        ? { ...drawn, command: { ...drawn.command, moveMode: this.paceFor(view, p, profile.aggression > 0.6 ? "fast" : "quiet", Infinity) } }
        : drawn;
      choices.push({ choice, entry: { command: choice.command, role, profile } });
    }

    let commands = this.commitAttackUtil(view, strategy, applyTeamwork(choices.map((c) => c.entry)));
    if (saveOrders) {
      commands = saveOrders;
    } else {
      commands = planUtility(view, strategy, commands, this.spatial, this.options.abilityEffect,
        { ...(this.options.plantTactics ? { groundReserve: this.groundReserve(view, plan.objective), denyDefuse: true } : {}), ...(this.options.flashCombat ? { flashCombat: true } : {}) });
      this.paceHit(view, plan, rng);
      this.commitSlowPlan(view, plan, rng);
      commands = this.commitPlanMovement(view, plan, commands, roleOf);
      commands = this.commitSpikeCarrier(view, strategy, commands, plan.objective, plan.executeGo && !plan.uncommitted);
    }
    commands = this.commitPostPlantContest(view, commands, rng);
    commands = this.commitDefenseHold(view, strategy, commands);
    commands = this.commitDefenseMid(view, plan, commands);
    commands = this.closeGunHolds(view, commands);
    if (!ordered) commands = this.commitDefenseRotation(view, plan, commands);
    commands = this.commitSiteGive(view, plan, commands);
    commands = this.commitDefenseChase(view, plan, commands, rng);
    commands = this.commitDefuser(view, commands, rng);

    // Route intent: every move order says how it wants to get there (route-intent.ts).
    commands = annotateRoutes(view, strategy, roleOf, commands, this.spatial);
    commands = this.defenseRoutesOnOwnGround(view, plan, commands);
    // own utility thrown into mid counts toward holding it for as long as a smoke lasts
    if (plan.mid && commands.some((c) => c.kind === "useAbility" && c.targetZone && this.midZones().has(String(c.targetZone)))) {
      plan.mid.utilityUntilClockMs = view.timeRemainingMs - SMOKE_WINDOW_MS;
    }

    const decision: PolicyDecision = { strategy, roles, commands };
    const trace: TeamRoundTrace = {
      contextId: view.contextId,
      scenarioRef: view.scenarioRef,
      teamId: String(view.teamId),
      side: view.side,
      openingStrategy: opening,
      finalStrategy: strategy,
      reconsidered: reconChanged,
      reconsiderReason: reconReason,
      plan: { opening, strategy, objective: plan.objective, feint: plan.feint?.site ?? null, decidedAtMs: plan.decidedAtMs, revisions: plan.revisions },
      evidence: {
        seenEnemies: view.observation.visibleEnemies.length,
        heardCues: view.observation.audibleEvents.map((s) => ({ kind: s.kind, confidence: s.confidence })),
        siteBias: enemySiteBias(view, this.spatial),
        opponentRead: this.opponentRead ?? null,
        hitBelief: plan.belief,
        midControl: plan.mid ? midControlState(plan.mid.c) : null,
        ...(this.info && iglId !== null ? { igl: iglId, reportsHeard: view.observation.teammateReports.length } : {}),
      },
      roles,
      players: choices.map(({ choice }, i) => ({
        playerId: String(alive[i]!.id),
        role: roleOf.get(String(alive[i]!.id)) ?? "support",
        chosenActionId: choice.chosenActionId,
        considered: choice.considered,
        reason: choice.reason,
      })),
      generation: {
        feasibleCount: generation.feasible.length,
        excludedCount: generation.excluded.length,
        selected: generation.selected?.id ?? null,
      },
      decision,
    };
    return { decision, trace };
  }
}
