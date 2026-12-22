import type { PlantPreferences, PlantSpotKind } from "./plant-spot.js";
// PROJECT V — round-simulator local types.
//
// Ties spatial + perception + combat + ability engines into one deterministic round
// loop (Handoff §17, README §28.1). Decision-making is behind the DecisionPolicy
// interface so PV-3's Decision Engine can replace the scripted stand-in later.
//
// Ids mirror @pv/shared-types (string-aliased). DecisionContext mirrors pv-core's
// action-schema DecisionContext: self + observation + public round facts only — NEVER
// the omniscient world (DECISION-004).

import type { CombatSkills, CombatCalibration } from "@pv/combat-engine";
import type { Vector3 } from "@pv/perception-engine";
import type { PlayerHumanity } from "@pv/player-humanity";
import type { MoveMode } from "./policy-contract.js";

export type PlayerId = string;
export type TeamId = string;
export type Side = "attack" | "defense";

/** Which inventory slot an ability occupies (maps to @pv/shared-types AbilityInventory). */
export type AbilitySlotKind = "basic" | "signature" | "ultimate";

export interface AbilityLoadoutSlot {
  readonly abilityId: string;
  /** Inventory slot; absent is treated as "basic". The "ultimate" slot is the player's ult. */
  readonly slot?: AbilitySlotKind;
  chargesRemaining: number;
  lastUsedAtMs: number | null;
}

/**
 * Tactical ratings in [0,1] (higher is better; league average 0.6). Mechanical skill (CombatSkills)
 * decides a fair duel; these decide how a player fares in the SITUATIONS around it:
 *  - gameSense: caught in a crossfire (양각) → scales the crossfire reaction penalty.
 *  - trading:   teammate's call on an enemy → how long that info stays usable (refrag window).
 *  - clutch:    last player alive against several → composure (reaction bonus / penalty).
 * See docs/STAT_OUTCOME_MATRIX.md for the full stat → outcome table.
 */
export interface TacticalTraits {
  readonly gameSense: number;
  readonly trading: number;
  readonly clutch: number;
  /**
   * Attribute-hook ratings (attr-hooks.ts; read only with SimConfig.attrHooks on, absent = 0.6):
   *  - positioning:  a holder's cover and off-angle choice.
   *  - lurking:      the lurker's quiet approach.
   *  - utilityUsage: ability effect radius.
   *  - agentMastery: ability cast windup.
   */
  readonly positioning?: number;
  readonly lurking?: number;
  readonly utilityUsage?: number;
  readonly agentMastery?: number;
}

export const AVERAGE_TRAITS: TacticalTraits = { gameSense: 0.6, trading: 0.6, clutch: 0.6 };

/** Trait reference point: a 0.6 player gets exactly the base (calibrated) value of each effect. */
export const TRAIT_BASELINE = 0.6;

export interface SimPlayer {
  readonly id: PlayerId;
  readonly teamId: TeamId;
  readonly side: Side;
  readonly agentId: string;
  position: Vector3;
  zoneId: string;
  facing: { x: number; y: number };
  health: number;
  armor: number;
  alive: boolean;
  weaponId: string;
  readonly skills: CombatSkills;
  /** Tactical (non-mechanical) ratings that decide the situational duel cases (default AVERAGE_TRAITS). */
  readonly traits?: TacticalTraits;
  /**
   * Per-player human tendencies for THIS agent (agent mastery / shot reliance / composure). Present
   * only when MatchConfig.playerHumanity is on; absent → the simulator runs exactly as before.
   */
  readonly humanity?: PlayerHumanity;
  /**
   * Utility attributes (ability mechanics: lineup knowledge, throw scatter, how fast a reveal is
   * called). Present only when SimConfig.abilityMechanics is on; absent → league average.
   */
  readonly utility?: UtilityAttributes;
  readonly abilities: AbilityLoadoutSlot[];
  ultimatePoints: number;
  ultimateCost: number;
  /** cached path (zone ids) the player is following, and index of the next waypoint. */
  path: string[];
  pathIndex: number;
  /** accumulated traversal time on the current edge (ms). */
  edgeProgressMs: number;
  moveMode: MoveMode;
}

export type SpikePhase = "carried" | "planting" | "planted" | "defusing" | "defused" | "detonated";

export interface SpikeState {
  phase: SpikePhase;
  carrierId: PlayerId | null;
  zoneId: string | null;
  position: Vector3 | null;
  plantProgressMs: number;
  defuseProgressMs: number;
  defuserId: PlayerId | null;
  /** absolute elapsed ms at which the spike detonates once planted. */
  detonateAtElapsedMs: number | null;
}

export interface SimState {
  readonly matchId: string;
  readonly roundId: string;
  readonly mapId: string;
  tick: number;
  elapsedMs: number;
  timeRemainingMs: number;
  readonly players: SimPlayer[];
  spike: SpikeState;
  /** 1-based round number within the match (surfaced to policies). Default 1. */
  readonly roundNumber?: number;
  /**
   * Things a body cannot walk through for a time (a physical wall). NOT vision blockers: a smoke
   * blocks sight and is walked through. No ability creates one yet — the catalog records walls as
   * vision blockers only — so this is set by scenarios / tests and by future verified rules.
   */
  readonly movementBlockers?: readonly MovementBlocker[];
  /** Each side's economy going into the round (surfaced to its own policy only). */
  readonly economy?: Readonly<Partial<Record<Side, { readonly credits: number; readonly lossBonusTier: number; readonly consecutiveLosses: number }>>>;
}

// The decision layer (DecisionPolicy / PolicyView / ActionCommand) follows PV-3's contract,
// mirrored in ./policy-contract.ts. The simulator consumes ActionCommand from there.

// ---- Output ----

export type SimEventKind =
  | "roundStart"
  | "move"
  | "abilityUsed"
  | "engage"
  | "kill"
  | "spikePickup"
  | "weaponPickup"
  | "orbPickup"
  | "plantStart"
  | "planted"
  | "defuseStart"
  | "defuseInterrupted"
  | "defused"
  | "detonated"
  | "landing"
  | "traversal"
  | "disengage"
  | "rePeek"
  | "humanity"
  | "roundEnd";

export interface SimEvent {
  readonly kind: SimEventKind;
  readonly tick: number;
  readonly elapsedMs: number;
  readonly actor?: PlayerId;
  readonly target?: PlayerId;
  readonly zoneId?: string;
  readonly detail?: string;
  /** abilityUsed with SimConfig.abilityLanding: where the effect sits (the landing / pop point) — the
   *  same origin the ability engine deployed it at. Absent otherwise (byte-identical default). */
  readonly position?: Vector3;
  /** abilityUsed with SimConfig.abilityLanding: the players a flash / concuss blinded (sorted ids) and
   *  how long (ms, the spec's flashDurationMs). Absent when nobody was caught or without the flag. */
  readonly blinded?: readonly PlayerId[];
  readonly blindMs?: number;
  /** abilityUsed with SimConfig.abilityLanding: the enemies a recon device revealed (sorted ids) and the
   *  reveal's length (ms, the spec's revealDurationMs when it has one). Absent otherwise. */
  readonly revealed?: readonly PlayerId[];
  readonly revealMs?: number;
}

export type RoundEndReason = "elimination" | "spikeDetonation" | "spikeDefused" | "timeExpired";

/** A movement blocker: a whole zone's floor, or a disc of floor. */
export interface MovementBlocker {
  readonly id: string;
  readonly zoneId?: string;
  readonly center?: Vector3;
  readonly radiusUnits?: number;
  readonly fromMs: number;
  readonly untilMs: number;
}

/** A navigation event of the round: a route planned / re-planned, or a goal found blocked / unreachable. */
export interface NavTraceEvent {
  readonly tick: number;
  readonly elapsedMs: number;
  readonly kind: "planned" | "replanned" | "blocked" | "unreachable";
  readonly playerId: string;
  readonly goalZone: string;
  readonly reason?: string;
  readonly pathLength?: number;
  readonly estimatedTravelMs?: number;
  readonly preference?: string;
  /** The order behind the move (the policy's `sourceActionId`), i.e. what the route is for. */
  readonly intent?: string;
  /** Where the player stood when the path was planned or refused. */
  readonly from?: { readonly x: number; readonly y: number; readonly z: number };
  /** The planned path: the points the player will walk through. */
  readonly waypoints?: ReadonlyArray<{ readonly x: number; readonly y: number; readonly z: number }>;
  /** The strategic route (zones), current zone first. */
  readonly zones?: readonly string[];
  /** Zones the planner was told to avoid and their cost — from the team's belief, never true positions. */
  readonly avoided?: ReadonlyArray<{ readonly zoneId: string; readonly cost: number }>;
  /** Ground patches (fire, slow) priced into the plan. */
  readonly hazards?: ReadonlyArray<{ readonly x: number; readonly y: number; readonly z: number; readonly radius: number }>;
}

/** One recorded frame of player positions — the basis for a replay track (PV-6). */
export interface TrackFrame {
  readonly tick: number;
  readonly elapsedMs: number;
  readonly players: ReadonlyArray<{
    readonly id: PlayerId;
    readonly side: Side;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly alive: boolean;
    /**
     * Enemies this player SEES on this tick — exactly the sight the engagement step used (the
     * perception engine's line of sight, FOV and range; a blinded player sees nobody). Ids, sorted.
     * Present on every living player's entry and on one killed this very tick (its sight when the
     * duel began); absent on players dead before the tick.
     */
    readonly sees?: readonly PlayerId[];
    /** True while the player is blinded by a flash (it then sees nobody). Absent otherwise. */
    readonly blind?: true;
    /** True while the knife is out (config.drawnWeapon). Absent otherwise. */
    readonly knife?: true;
    /** Gaze (unit vector, horizontal): where the player's crosshair points this tick. Living players. */
    readonly facing?: { readonly x: number; readonly y: number };
    /** What it is looking at: an enemy it sees, a believed threat, its held angle, or the way ahead. */
    readonly gaze?: "enemy" | "threat" | "hold" | "route";
    /** The point it chose to look at (gaze "enemy" / "threat"; gaze model only). */
    readonly look?: { readonly x: number; readonly y: number; readonly z: number };
  }>;
}

// ---- Perception/belief time series (PV-6 fog-of-war + Belief heatmap, recordPerception) ----
// Structural mirror of @pv/replay-engine's PerceptionTrack/PerceptionSnapshot (claude/pv-replay
// f9f7a09). Kept local so the round-simulator has no build dependency on PV-6's package; the
// shapes match field-for-field, so toPv6ReplayFormat's output is a drop-in for its `perception`.
// This is OBSERVATION/BELIEF, never ground truth (DECISION-004) — one track per team.

/** An enemy as a team currently sees or last saw them (never ground truth). */
export interface PerceptionObservedEnemy {
  readonly enemyId: string | null;
  readonly zone: string;
  readonly pos?: { readonly x: number; readonly y: number; readonly z: number } | null;
  readonly lastSeenMsAgo: number;
  readonly currentlyVisible: boolean;
}

/** Probability mass this team assigns to an enemy being in a zone (0..1; need not sum to 1). */
export interface ZoneBelief {
  readonly zone: string;
  readonly p: number;
}

/** A sound contact localized to a zone. For an ability cast (utility-intel) it may carry identity. */
export interface SoundCue {
  readonly zone: string;
  readonly kind?: string | null;
  readonly tMsAgo?: number;
  /** For a heard ability cast: the agent (if the cast was clear enough), else null. */
  readonly agentId?: string | null;
  /** For a heard ability cast: the effect family (smoke/flash/recon/...), else null. */
  readonly abilityKind?: string | null;
  /** 0..1 confidence of the cue (drives the icon's alpha on the 2D map). */
  readonly confidence?: number;
}

/** One region's estimated enemy headcount in a {@link TeamHypothesis}. */
export interface HypothesisHeadcount {
  readonly region: string;
  readonly low: number;
  readonly high: number;
  readonly estimate: number;
}
/** An agent the hypothesis located to a region from a heard / seen cast. */
export interface HypothesisLocatedAgent {
  readonly agentId: string | null;
  readonly abilityKind: string | null;
  readonly region: string | null;
  readonly zone: string;
}
/**
 * The IGL's explicit utility-intel read for display (DECISION-004: observation/belief only).
 *
 * STRUCTURED, ASCII-ONLY: the Korean sentence is built in the renderer from these fields, never
 * serialized here. (A Korean string in the per-tick perception stream corrupts at the line
 * protocol's chunk boundaries — see docs/handoff/utility-intel.md §determinism.)
 */
export interface TeamHypothesis {
  readonly planHint: string | null;
  readonly targetRegion: string | null;
  readonly stackedRegion: string | null;
  readonly confidence: number;
  readonly headcounts: readonly HypothesisHeadcount[];
  readonly located: readonly HypothesisLocatedAgent[];
  /** Zones of the evidence behind the read (for the UI to highlight). */
  readonly evidenceZones: readonly string[];
}

/** One team's belief at one sampled instant. tMs is round-relative (the match merger offsets it). */
export interface PerceptionSnapshot {
  readonly tMs: number;
  readonly roundNum?: number | null;
  readonly observedEnemies: readonly PerceptionObservedEnemy[];
  readonly beliefZones: readonly ZoneBelief[];
  readonly sounds?: readonly SoundCue[];
  /** The utility-intel hypothesis this team held at this instant (only when utility-intel is on). */
  readonly hypothesis?: TeamHypothesis;
}

/**
 * A whole team's perception time series. `teamIdx` here is SIDE-BASED for a single round
 * (0 = attack, 1 = defense) with `side` set; the match-level merger remaps to the real team
 * index using `side` + that round's attacker.
 */
export interface PerceptionTrack {
  readonly teamIdx: number;
  readonly side?: Side | null;
  readonly intervalTicks?: number | null;
  readonly snapshots: readonly PerceptionSnapshot[];
}

// ---- Command execution trace (policy-debugging aid for PV-3, config.traceCommands) ----

export type CommandTracePhase =
  | "issued" // a policy command was received for this player
  | "move" // a zone-hop was executed
  | "arrived" // the player reached the end of its move path
  | "plant" // a plant command was evaluated (see `result` for why it did/didn't start)
  | "ability" // a useAbility command was evaluated
  | "defuse"; // a defuse command was evaluated

/** One step in the command→execution trace. `result` carries the outcome / rejection reason. */
export interface CommandTraceEvent {
  readonly tick: number;
  readonly elapsedMs: number;
  readonly playerId: PlayerId;
  readonly phase: CommandTracePhase;
  /** The ActionCommand kind involved (for "issued"). */
  readonly command?: SimEventKind | string;
  readonly targetZone?: string;
  readonly fromZone?: string;
  readonly toZone?: string;
  readonly abilityId?: string;
  /**
   * Outcome / rejection reason. For "plant": "started" | "planting" | "notPlantableZone" | "notOnPlantArea" |
   * "noCarrier" | "notCarrier" | "dead". For "ability": "used" | "noSlot" | "unavailable" |
   * "noSpec". For "defuse": "started" | "notAtSpike" (beyond DEFUSE_REACH_UNITS) | "dead". For "issued": "deferred"
   * when held by executeAtMs, else "active".
   */
  readonly result?: string;
  /** Why (a navigation failure's reason). */
  readonly reason?: string;
}

/**
 * One duel's first-contact state — the posture inputs that decide an opening duel. Captured
 * for every engagement when config.traceCommands is on, so a policy's opening-duel win rate can
 * be explained (who saw first, pre-aim/holding vs moving, flashed, distance, zones).
 */
export interface EngagementRecord {
  readonly tick: number;
  readonly elapsedMs: number;
  readonly attackerId: PlayerId;
  readonly defenderId: PlayerId;
  readonly attackerZone: string;
  readonly defenderZone: string;
  readonly distanceMeters: number;
  readonly attackerSawDefender: boolean;
  readonly defenderSawAttacker: boolean;
  /** Who had first sight (the reaction-time edge): "attacker" | "defender" | "mutual". */
  readonly firstSight: "attacker" | "defender" | "mutual";
  /** preAim = sees the enemy, is not seen back, and is not moving (a held angle). */
  readonly attackerPreAim: boolean;
  readonly defenderPreAim: boolean;
  readonly attackerMoving: boolean;
  readonly defenderMoving: boolean;
  /** Angle-advantage reaction delay each side carried into the duel (ms; the nearer-the-corner side). */
  readonly angleDelayMs?: { readonly attacker: number; readonly defender: number };
  /** The side caught in a crossfire (exposed to a second enemy's sightline), if any. */
  readonly crossfire?: { readonly attacker: boolean; readonly defender: boolean };
  /** The side whose team had a fresh call on the other's position (infoWindowMs). */
  readonly info?: { readonly attacker: boolean; readonly defender: boolean };
  readonly attackerFlashedMs: number;
  readonly defenderFlashedMs: number;
  /** Gaze error (deg) each side's crosshair had off the other at first contact (Fitts aim offset). */
  readonly aimOffsetDeg?: { readonly attacker: number; readonly defender: number };
  /** When each side could first fire (ms after contact; combat-engine readyDelayMs). */
  readonly readyMs?: { readonly attacker: number; readonly defender: number };
  /** Gaze model: the peek in this contact (who peeked, how), whether it ended as a disengage, and the spike phase. */
  readonly peek?: { readonly side: "attack" | "defense"; readonly kind: string; readonly rePeek: boolean };
  readonly disengaged?: boolean;
  readonly spikePhase?: string;
  /** What each side was looking at (gaze source) at first contact. */
  readonly gaze?: { readonly attacker: string; readonly defender: string };
  /**
   * Set when a side came out of a vision blocker into this duel (present only then): it crossed a
   * smoke-cut sightline on the hop that started the duel, so it had no sight until it was out.
   * `watched` = the other side was holding that smoke edge (stationary, facing it, not blind).
   */
  readonly smokeExit?: { readonly attacker: boolean; readonly defender: boolean; readonly watched: boolean };
  /** Winning side of this duel, or null if no one died this duel. */
  readonly winnerSide: Side | null;
}

/**
 * An observable cue a shot gave the OTHER team (world event → observation). Physical facts decide
 * which channels exist — sound propagates over the map's sound graph; a tracer needs a weapon
 * whose tracers enemies can see and a sightline onto the shot's path — and each channel localises
 * the shooter with a different confidence. The cue is evidence, not ground truth: it feeds the
 * observing team's intel/belief and never the combat resolution itself.
 */
export interface ShotCue {
  readonly tick: number;
  readonly elapsedMs: number;
  readonly shooterId: PlayerId;
  readonly weaponId: string;
  /** Zone the shot came from (zone-level localisation) and that zone's centre. */
  readonly zoneId: string;
  readonly zonePosition: Vector3;
  readonly observerSide: Side;
  readonly channel: "sound" | "tracer";
  /** 0..1 — how firmly this cue localises the shooter. */
  readonly confidence: number;
}

/**
 * An observable cue an ability gave the OTHER team (world event → observation), the ability
 * counterpart of {@link ShotCue}. Two channels, decided by physical facts:
 *  - "sound": the cast was heard over the map's sound graph → zone = the CASTER's zone (loose);
 *  - "sight": the deployed effect (smoke / wall / fire / slow field) is seen by someone with a
 *    sightline onto it → zone = the EFFECT's zone. This says where utility is being committed,
 *    not where the caster stands (a smoke is thrown from range).
 * Zone-level evidence only — never the caster's position. It feeds the observing team's
 * observation (and, for a heard cast, its intel on the caster), never the combat resolution.
 */
export interface AbilityCue {
  readonly tick: number;
  readonly elapsedMs: number;
  readonly casterId: PlayerId;
  readonly abilityId: string;
  readonly effectType: string;
  /** The caster's agent (utility-intel): the audio's identity, degraded by clarity when heard. */
  readonly agentId?: string | null;
  readonly zoneId: string;
  readonly zonePosition: Vector3;
  readonly observerSide: Side;
  readonly channel: "sound" | "sight";
  /** 0..1 — how much this cue is worth as evidence about `zoneId`. */
  readonly confidence: number;
}

/**
 * Report-only measurements of a round (config.collectStats): how the bodies moved and crowded.
 * Nothing in the simulation reads them; the validator turns them into batch metrics
 * (tools/data-validator engine metrics). Collecting them does not change the outcome.
 */
export interface RoundStats {
  /** Ticks simulated. */
  readonly ticks: number;
  /** Ticks on which at least one pair of living bodies on the same floor stood closer than BODY_OVERLAP_UNITS. */
  readonly overlapTicks: number;
  /** Smallest same-floor centre distance between two living bodies this round (uu; Infinity if never measured). */
  readonly minPairDistance: number;
  /** Each attacker's first entry into a plantable (site) zone, in order of arrival. */
  readonly siteArrivals: ReadonlyArray<{ readonly playerId: PlayerId; readonly zoneId: string; readonly atMs: number }>;
  /** Where the living players of each side stood (zone ids), once per decision step. */
  readonly zonePresence: ReadonlyArray<{ readonly atMs: number; readonly attack: readonly string[]; readonly defense: readonly string[] }>;
  /** Each attacker's zones in the order walked (repeats collapsed) up to its first site entry, its death or the round end. */
  readonly attackerRoutes: Readonly<Record<PlayerId, readonly string[]>>;
  /** Peeks by technique (gaze model; all 0 without it), re-peeks and disengages (jiggles that drew no kill). */
  readonly peeks: { readonly walkIn: number; readonly swing: number; readonly slice: number; readonly jiggle: number; readonly rePeek: number; readonly disengage: number };
  /** Crowd handling: mover-ticks queued / giving way, give-ups (squeezed past), stack-up waits at boundaries. */
  readonly crowd: {
    readonly queueTicks: number;
    readonly queuePushes: number;
    readonly yieldTicks: number;
    readonly yieldPushes: number;
    /** Stack-up episodes (a mover holding at a boundary for a teammate), mover-ticks spent so, and episodes cut by STACK_MAX_WAIT. */
    readonly stackWaits: number;
    readonly stackWaitTicks: number;
    readonly stackTimeouts: number;
  };
}

/**
 * Stop time (ms) of the legacy (gaze-off) duel model: an aggregate calibrated on 160 Ascent matches
 * (STAT_OUTCOME_MATRIX §2.7) that also absorbs what that model does not have (aim time, tracking a
 * swing). The gaze model uses combat-engine's physical stopMs instead.
 */
export const LEGACY_STOP_MS = { run: 700, walk: 350 } as const;

/** Two bodies whose centres are closer than this (uu, ≈ 0.85 body widths) overlap (report-only metric). */
export const BODY_OVERLAP_UNITS = 30;

/**
 * Per-player combat tally of a round, summed from each duel's shot events (config.collectBoxScore).
 * Report-only: the simulation never reads it, so collecting it cannot change the round outcome —
 * it is gunfire only (molly / detonation deaths are not duels and are not counted here). Gives the
 * post-match box score its damage-based columns (ADR, headshot %). Shots with a location:
 * headshotHits + bodyHits + legHits = shotsHit.
 */
export interface PlayerCombatTally {
  /** Total post-armor damage this player dealt to enemies with gunfire. */
  damageDealt: number;
  headshotHits: number;
  bodyHits: number;
  legHits: number;
  shotsFired: number;
  shotsHit: number;
}

export type RoundCombatTally = Readonly<Record<PlayerId, PlayerCombatTally>>;

export interface RoundResult {
  readonly winner: Side;
  readonly reason: RoundEndReason;
  readonly endedAtTick: number;
  readonly endedAtElapsedMs: number;
  readonly events: readonly SimEvent[];
  readonly survivors: Readonly<Record<Side, PlayerId[]>>;
  /** Side of each player this round (for validation export roster). */
  readonly roster: Readonly<Record<PlayerId, Side>>;
  /** Per-tick position frames, present only when config.recordTracks is true. */
  readonly tracks?: readonly TrackFrame[];
  /** Drawn-weapon tally (config.drawnWeapon): ticks knife-out, draws, contacts that owed equip time and the time owed. */
  readonly drawnWeapon?: { readonly knifeTicks: number; readonly draws: number; readonly caught: number; readonly debtMs: number; readonly caughtAttack: number; readonly caughtDefense: number; readonly caughtKnifeOut: number };
  /** Navigation events (routes planned / re-planned, goals blocked or unreachable); with traceCommands or recordTracks. */
  readonly navTrace?: readonly NavTraceEvent[];
  /** Per-team observation/belief series, present only when config.recordPerception is true. */
  readonly perception?: readonly PerceptionTrack[];
  /** Command→execution trace, present only when config.traceCommands is true. */
  readonly commandTrace?: readonly CommandTraceEvent[];
  /** Every shot cue the teams observed, present only when config.traceCommands is true. */
  readonly cueTrace?: readonly ShotCue[];
  /** Every ability cue the teams observed, present only when config.traceCommands is true. */
  readonly abilityCueTrace?: readonly AbilityCue[];
  /**
   * What every ability did, for the visuals (docs/handoff/ability-mechanics.md §event contract):
   * casts with landing points, wall end points, device pulses / routes / reveal targets, durations.
   * Present whenever an ability was cast this round (abilities on); absent otherwise.
   */
  readonly abilityEvents?: readonly AbilityVisualEvent[];
  /** Ability-mechanics counts for reports (config.abilityMechanics on). */
  readonly abilityMechanics?: { readonly reveals: number; readonly outline: number; readonly deviceSight: number; readonly feedback: number; readonly destroyed: number; readonly lineupsKnown: number; readonly lineupsImprovised: number; readonly clears: number };
  /** First-contact posture of every duel, present only when config.traceCommands is true. */
  readonly engagementTrace?: readonly EngagementRecord[];
  /** Report-only movement / crowd measurements, present only when config.collectStats is true. */
  readonly stats?: RoundStats;
  /** Per-player gunfire tally (damage / headshots / shots); present only when config.collectBoxScore is true. */
  readonly combat?: RoundCombatTally;
  /**
   * Each side policy's information trace (per-player knowledge, comms events, minimap spots, trust),
   * present when config.traceCommands or config.recordPerception is on and the policy provides one.
   */
  readonly information?: Readonly<Record<Side, unknown>>;
  /**
   * The buy phase that preceded the round (config.buyPhaseMs > 0): where each player set up, and —
   * with recordTracks — a frame per tick at negative elapsedMs (−durationMs … −tickMs).
   */
  readonly buyPhase?: {
    readonly durationMs: number;
    readonly tracks?: readonly TrackFrame[];
    readonly setups: ReadonlyArray<{ readonly playerId: PlayerId; readonly side: Side; readonly planZone: string; readonly zoneId: string }>;
  };
  /** Where the spike went down (rounds with a plant only). */
  readonly plant?: PlantRecord;
}

/** Where and how the spike was planted (plant-spot.ts). */
export interface PlantRecord {
  readonly zoneId: string;
  /** Site letter, null when the zone is not a derived site. */
  readonly site: string | null;
  readonly position: Vector3;
  /** When the plant completed (ms into the round). */
  readonly atMs: number;
  /** The candidate spot the spike lies on (within 150 uu), null for an off-list spot. */
  readonly spotId: string | null;
  readonly spotKind: PlantSpotKind | "other";
  /** The spot the carrier set out for, and who chose it. */
  readonly intendedSpotId: string | null;
  readonly by: "auto" | "manager" | null;
}

export interface SimConfig {
  readonly tickMs: number;
  readonly roundTimeMs: number;
  readonly decisionIntervalTicks: number;
  readonly plantDurationMs: number;
  readonly defuseDurationMs: number;
  /**
   * Half-defuse checkpoint (ms; game-rules spike.ts defuseHalfwayMs = 3500): a defuse let go after it
   * resumes from it. 0 / absent = progress always resets (the pre-A3 engine).
   */
  readonly defuseHalfwayMs?: number;
  readonly spikeTimerMs: number;
  /**
   * A mover told what to watch on arrival (the order's `aimZone`) takes a covered spot that sees
   * it, instead of standing near the zone's anchor. Off by default: measured on 160 matches it
   * moves the round-outcome mix away from the real one (NAVIGATION_ENGINE.md §7.3).
   */
  readonly coverSpots: boolean;
  readonly seed: number;
  readonly recordTracks: boolean;
  /** Record per-team observation/belief snapshots (PV-6 fog-of-war). Off by default (cost). */
  readonly recordPerception: boolean;
  /**
   * Attach the utility-intel hypothesis (IGL skill-sound read) to each recorded perception snapshot
   * for the desktop intel panel / 2D map. Only matters with recordPerception on. Off by default.
   */
  readonly utilityIntel?: boolean;
  /** Record a command→execution trace (policy debugging for PV-3). Off by default. */
  readonly traceCommands: boolean;
  /** Collect report-only movement / crowd measurements (RoundResult.stats). Off by default; passive. */
  readonly collectStats?: boolean;
  /**
   * Collect the per-player gunfire tally (RoundResult.combat): damage, headshots and shots summed
   * from each duel's shot events, for the post-match box score (ADR, headshot %). Off by default;
   * passive — summing already-resolved duel events never touches the RNG or the outcome, and it is
   * O(duels), not per-tick, so the tick cost is zero.
   */
  readonly collectBoxScore?: boolean;
  /**
   * Gaze model (gaze.ts, docs/ENGINE_TRUTH.md §8): facing is state that turns at a bounded rate
   * toward what the player chooses to watch (an enemy it sees > a believed threat no teammate
   * watches > the plan's angle / the way ahead); holders put the crosshair on the watched zone's
   * peek point; post-plant guards split the spike zone's entries; and the time to the first shot is
   * perception + Fitts aim time over the crosshair's angle off the enemy (combat-engine
   * aimOffsetDeg) instead of the pre-aim flag. OFF by default until the engine is recalibrated with
   * it (measured effect: §8).
   */
  readonly gaze?: boolean;
  /**
   * Wall-aware line of sight (perception-engine Navigator.segmentClear): a positive sight is verified
   * against the map geometry along the real eye-line, not just between the two roadmap nodes the
   * bodies snap to — so a defender cannot "see through a wall" by snapping to the open node beside
   * their cover. Committed data only (nav + vis); no per-tick mesh raycast. Default OFF (flag): the
   * check is correct but shifts the engagement mix defense-ward on the pre-fix-calibrated constants.
   */
  readonly wallSight?: boolean;
  /**
   * Map-sense pre-aim (docs/handoff/pv7-wall-sight.md §6): a wallSight-ON compensator. An attacker
   * entering blind onto a stationary holder pre-places its crosshair on the commonly-held angle from
   * map knowledge, discounting its surprise delay — the role the removed false through-wall sight used
   * to play, earned from map sense instead. Default OFF; only meaningful with wallSight ON.
   */
  readonly attackPreaim?: boolean;
  /**
   * Entry trade (docs/handoff/pv7-wall-sight.md §9): a wallSight-ON compensator. A teammate's death
   * writes a high-confidence call on the killer into the team's duel intel, so the next teammate to
   * fight that killer swings pre-aimed (a trade) instead of entering blind. Grounded in open-aim's
   * trade model (ally death → a swing within ~1 s, once per kill). Default OFF.
   */
  readonly entryTrade?: boolean;
  /**
   * Post-kill re-acquire (docs/handoff/vct-flow.md §4.3): after a kill, the killer cannot threaten a
   * DIFFERENT enemy until it has physically swung onto it — the engine's own aim model
   * (perception reaction + Fitts flick over the real angle between the dead body and the new target).
   * Until then it does not see first, so a trader who has eyes on it gets the jump. This stops one
   * entry gun from winning several 1v1s in successive ticks (measured pre-plant chain-kill gap p50
   * 200 ms — far under open-aim's re-acquire 0.15–0.35 s and trade swing 0.3–1.0 s). One grounded
   * function of the existing combat params and the real geometry; no fitted constant. Default OFF;
   * off is byte-identical (the gate is skipped entirely).
   */
  readonly postKillReacquire?: boolean;
  /**
   * Attribute hooks (attr-hooks.ts; docs/STAT_OUTCOME_MATRIX.md "Attribute hooks"): positioning →
   * cover + off-angle, lurking → the lurk's quiet approach, utilityUsage → effect radius,
   * agentMastery → cast windup, weaponControl → spray decay, crosshairPlacement + angle → leg share,
   * movement → counter-strafe. `true` = DEFAULT_ATTR_HOOKS; an object overrides coefficients.
   * Every term is zero for a 0.6 player. Default OFF; off is byte-identical.
   */
  readonly attrHooks?: boolean | Partial<import("./attr-hooks.js").AttrHookParams>;
  /**
   * Sound detail (docs/ENGINE_TRUTH.md §9): a landing off a drop is a sound whose reach grows with
   * the fall (perception-engine landingSound), and gunfire masks quieter cues (footsteps, landings)
   * for listeners it is much louder for (isMasked). OFF by default until measured into calibration.
   */
  readonly soundDetail?: boolean;
  /**
   * Floor items (floor-items.ts): dropped guns can be picked up mid-round, and ultimate orbs at
   * `orbs` (from the map's objects data) are taken once per round. OFF (undefined) by default.
   */
  readonly floorItems?: { readonly orbs?: readonly { readonly id: string; readonly position: Vector3 }[] };
  /**
   * The attacking team's plant preference per site letter (plant-spot.ts PlantChoice: auto, a spot
   * kind, or a spot id). Absent / "auto": the carrier chooses by game sense and situation.
   */
  readonly plantPreference?: PlantPreferences;
  /**
   * Plant tactics (plant-spot.ts, ENGINE_TRUTH §12): the carrier plants on a chosen candidate spot,
   * post-plant guards take posts by the spike's position, and post-plant fire / slow fields thrown
   * into the spike's zone land on the spike. OFF (undefined) by default; the plant spot is recorded
   * either way.
   */
  readonly plantTactics?: boolean;
  /**
   * Eco close hold (docs/handoff/recal2.md §1.3): a defender holding a way in before the plant with a
   * short-range weapon (a shotgun, SMG or sidearm — the families a rifle out-ranges) takes the fight
   * inside its gun's effective range. It pulls its hold spot in so the way in is seen from within the
   * weapon's full-damage range (damageBands[0].maxRangeMeters, the distance beyond which the gun's
   * damage falls off), keeping a covered angle within that budget. Rifles and snipers keep their
   * angles, so only weak-buy (eco) holds change. OFF (undefined) by default — byte-identical without
   * it; the policy's `holdClose` flag is otherwise inert on a `hold` command.
   */
  readonly ecoCloseHold?: boolean;
  /**
   * flashCombat (PV9, docs/handoff/abilities2.md §9). Ability-mechanics only. Continuizes a flash's
   * experienced blind by the geometry at the pop (view angle, distance; ability-engine
   * experiencedBlindGeo) instead of the binary turned/not-turned, so a flashed duel is no longer a
   * near-certain loss: a holder looking off-angle or far is barely blinded, one looking at the pop
   * takes it in full. OFF (undefined) by default — byte-identical without it (the geometry branch is
   * only taken when set, and abilities-off never reaches it).
   */
  readonly flashCombat?: boolean;
  /**
   * Record where each ability landed (SimEvent.position on abilityUsed → the exported abilityUse `at`),
   * so a viewer can draw a smoke / wall / molly / flash pop where it sits instead of on the caster.
   * Output only — no decision reads it. OFF (undefined) by default: the export keeps `at: null`.
   */
  readonly abilityLanding?: boolean;
  /**
   * Map-aware retake execution (docs/handoff/map-aware-retake.md). With it, the post-plant guard's
   * crosshair-placement advantage over the swinging retaker (PREAIM_PEEK_FLOOR_POST) is no longer a
   * single global constant: it scales with the site's measured retake geometry (how tightly the
   * guards can pre-aim the swing the retaker must clear). The floor is the share of the peeker's
   * advantage the guard still pays, so a lower floor is a stronger guard. On a short, covered site
   * where a guard holds the one angle the retaker shows on, it pays almost nothing (a lower floor →
   * the naked retake is weaker, which it is on Ascent-like geometry); on an open site where the
   * retaker's swing spreads across sightlines no single pre-aim covers, the guard pays the advantage
   * (a higher floor → the retake digs the spike out more, as real open-map retakes do with the
   * utility this abilities-off model lacks). The geometry is measured once per plant
   * zone and cached (no per-tick cost). Requires the gaze model; OFF (undefined) by default, so the
   * default game and the gaze/plantTactics bundle are byte-identical without it. See the handoff for
   * the physical derivation.
   */
  readonly mapAwareRetake?: boolean;
  /**
   * Drawn weapon (drawn-weapon.ts, docs/ENGINE_TRUTH.md §13): a runner holds the knife while no enemy
   * can reach it sooner than its gun takes to raise, and runs faster for it; with the gun up it runs at
   * the gun class's share of that speed; meeting an enemy mid-draw owes the rest of the equip time.
   * `true` uses DEFAULT_DRAWN_WEAPON; an object overrides parts of it. OFF (undefined) by default —
   * without it every body runs at one speed and the default game is byte-identical.
   */
  readonly drawnWeapon?: boolean | Partial<import("./drawn-weapon.js").DrawnWeaponParams>;
  /** Sampling interval for recordPerception, in ticks. Defaults to decisionIntervalTicks. */
  readonly perceptionIntervalTicks?: number;
  /** HP lost per tick while a body is inside a molly / area-denial patch (manual-approx). */
  readonly mollyDamagePerTick: number;
  /**
   * Movement-speed multiplier inside a slow field (manual-approx: the catalog carries no slow
   * magnitude). Crossing the field costs the extra time of its chord at this speed.
   */
  readonly slowSpeedMultiplier: number;
  /**
   * Peeker's advantage (ms): how stale a stationary holder's picture of a MOVING enemy is — the
   * peeker is already further out than the holder sees, so the holder reacts this much later even on
   * mutual sight. It follows from latency, not from a team's choice, so it is not a match option.
   * NOTE: the default 180 (DEFAULT_CONFIG) is a calibrated aggregate (opening-duel rate, README §31;
   * 210 before the real-roster refit), not a measured latency — a proxy (ENG-7 ledger).
   * The opposing effect, the angle advantage, is derived from geometry (situational.ts).
   */
  readonly peekerAdvantageMs: number;
  /**
   * Post-plant guard crosshair (gaze OFF): the share F_post of the peeker's advantage a stationary
   * attacker pays to a moving enemy while the spike is down — it holds a known line (every retake
   * comes to the spike). Paid = peekerAdvantageMs · clamp(F_post − (crosshairPlacement − 0.6), 0.2, 1).
   * 1 = off (the full advantage). With gaze ON the gaze model's own post-plant floor applies instead.
   */
  readonly guardCrosshairPost?: number;
  /**
   * Crossfire (양각) — Hick–Hyman law slope b (ms per bit): a player exposed to n extra enemy guns
   * (enemies with line of sight onto its zone, beyond the one it is duelling) reacts
   * b · log2(n + 1) later and loses any pre-aim edge. This is what makes numbers count.
   */
  readonly crossfirePenaltyMs: number;
  /**
   * Info half-life (ms): a teammate's call on an enemy still in the same zone is worth
   * w = 2^(−Δt / halfLife); the surprise delay of not seeing first is scaled by (1 − w), and a call
   * fresher than one half-life also denies the holder's pre-aim. No info → full surprise penalty.
   */
  readonly infoWindowMs: number;
  /**
   * Attrition: share of the damage a duel's survivor took that carries into its next fight
   * (0 = every duel at full health, 1 = all of it). Below 1 stands in for what the sim does not
   * model between fights (cover, heals, disengaging).
   * Default 0.4 (fitted on real rosters; ENGINE_TRUTH.md §4).
   */
  readonly damageCarryover: number;
  /** Optional combat-engine calibration applied to every duel (PV-2 stats seam). */
  readonly combatCalibration?: CombatCalibration;
  /**
   * Buy phase (buy-phase.ts; docs/MOVEMENT_STYLE.md §2): this long (ms) before the round goes live,
   * both teams move behind their barriers into the round plan's setup. 0 / absent = players start
   * where the round's state puts them (the pre-buy-phase engine). The match runner sets it from
   * ROUND_RULES.buyPhaseMs.
   */
  readonly buyPhaseMs?: number;
  /**
   * Per-player movement style (movement-style.ts): own lane and spacing, a choice among near-optimal
   * routes, stop-and-check moments, a quiet lurk. Off = every player moves the executor's one way.
   * The match runner turns it on.
   */
  readonly movementStyle?: boolean | import("./movement-style.js").MovementStyleParts;
  /**
   * Player humanity (player-humanity.ts): agent mastery degrades ability-cast quality (misplaced /
   * late / forgotten casts, teammate flashes, missed lineups), shot reliance drives dry peeks, low
   * composure adds pressure noise. Each perturbation is gated on the player's own `humanity`, so
   * with this off (or no humanity on a player) the round is byte-identical. OFF by default.
   */
  readonly playerHumanity?: boolean;
  /**
   * Ability mechanics (ability-mechanics.ts; docs/handoff/ability-mechanics.md): lineups and throw
   * scatter from utility skill, info devices that pulse / fly / get shot off, reveals that reach the
   * revealer first and the team by voice, Fault Line strips and Viper walls along a line. Needs
   * abilities (RoundSimulatorDeps.abilityMechanics data). `true` = default tuning; an object
   * overrides parts of it. OFF (undefined) by default — byte-identical without it.
   */
  readonly abilityMechanics?: boolean | Partial<import("@pv/ability-engine").AbilityMechanicsTuning>;
}

/** Utility attributes in [0,1] (game-data: agentMastery per assigned agent, utilityUsage, communication, mapAwareness). */
export interface UtilityAttributes {
  readonly agentMastery: number;
  readonly utilityUsage: number;
  readonly communication: number;
  readonly awareness: number;
}

/** Someone an ability did something to (for the visuals). */
export interface AbilityVisualTarget {
  readonly playerId: string;
  /** Where the target stood when it happened. */
  readonly position: Vector3;
  readonly effect: "revealed" | "flashed" | "concussed" | "suppressed" | "nearsighted";
  readonly durationMs: number;
  /** v2 flash: the target turned its screen away before the pop (brief blind only). */
  readonly turnedAway?: boolean;
}

/**
 * One thing an ability did, in the round's elapsed clock (docs/handoff/ability-mechanics.md §3).
 * kind:
 *  - cast       every cast: from (caster), landing, zone, radius, duration, targets (flash/suppress at
 *               once), wall {a,b} for a line wall, lineup {id, known, errorUnits} when thrown with mechanics
 *  - pulse      a device scan / a drone-tag ping: landing (device), radius, targets revealed
 *  - tag        Owl Drone dart: the tagged enemy
 *  - contact    a scout (dog / prowler / wingman) went off: targets concussed / nearsighted
 *  - lineFire   Fault Line: line {a,b,widthUnits}, targets concussed
 *  - feedback   a hit notice (Guiding Light): count flashed at the pop
 *  - clearCall  an empty scan called clear over zoneId
 *  - destroyed  a device shot off (destroyedBy)
 *  - expire     a device finished (scouts carry the path they flew)
 */
export interface AbilityVisualEvent {
  readonly kind: "cast" | "pulse" | "tag" | "contact" | "lineFire" | "feedback" | "clearCall" | "destroyed" | "expire";
  readonly tMs: number;
  readonly instanceId: string;
  readonly abilityId: string;
  readonly agentId: string | null;
  readonly casterId: string;
  readonly side: Side;
  readonly effectType: string;
  readonly from?: Vector3;
  readonly landing?: Vector3;
  readonly zoneId?: string;
  readonly radiusUnits?: number;
  readonly durationMs?: number;
  readonly wall?: { readonly a: Vector3; readonly b: Vector3; readonly heightUnits: number; readonly thicknessUnits: number };
  readonly line?: { readonly a: Vector3; readonly b: Vector3; readonly widthUnits: number };
  readonly path?: readonly Vector3[];
  readonly targets?: readonly AbilityVisualTarget[];
  readonly lineup?: { readonly id: string | null; readonly known: boolean; readonly errorUnits: number; readonly standZone: string | null };
  readonly pulseIndex?: number;
  readonly count?: number;
  readonly destroyedBy?: string;
}

export const DEFAULT_CONFIG: SimConfig = {
  tickMs: 100,
  roundTimeMs: 100000,
  decisionIntervalTicks: 5,
  plantDurationMs: 4000,
  defuseDurationMs: 7000,
  spikeTimerMs: 45000,
  coverSpots: false,
  seed: 1,
  recordTracks: false,
  recordPerception: false,
  traceCommands: false,
  attackPreaim: false, // map-sense pre-aim (wallSight-ON compensator); default OFF
  entryTrade: false, // entry trade: a kill seeds a trade call to the loser's team; default OFF
  wallSight: false, // wall-aware LoS behind a flag (default OFF): ON passes the wall check but shifts
  //                   the engagement mix defense-ward on the current (pre-fix-calibrated) constants,
  //                   so it does not meet the Ascent gate. docs/handoff/pv7-wall-sight.md.

  mollyDamagePerTick: 6, // ~60 HP/s inside a fire patch (manual-approx)
  slowSpeedMultiplier: 0.5, // manual-approx (no catalog value)
  crossfirePenaltyMs: 60, // Hick–Hyman slope (ms/bit); calibrated on 160 Ascent matches (8/8 judged)
  infoWindowMs: 2000,
  // VALORANT has no health regeneration, so the physical value is 1; the missing 0.6 stands for what
  // the sim does not model between fights (cover, falling back, stall utility the default
  // abilities-off game has none of). Fitted on real rosters, seeds 1–160 (8/8 judged, attack 0.501),
  // confirmed on 161–320 and 321–480 — docs/ENGINE_TRUTH.md §4.
  damageCarryover: 0.4,
  peekerAdvantageMs: 180,
};
