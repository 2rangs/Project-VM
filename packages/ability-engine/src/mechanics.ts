// PROJECT V — ability mechanics: how an initiator's info skill, a wall, a stun line or a thrown
// lineup actually behaves once it leaves the hand (docs/STAT_OUTCOME_MATRIX.md §ability mechanics,
// docs/handoff/ability-mechanics.md).
//
// The PV-4 ability model deploys a STATIC effect (a smoke sphere, a fire disc, a one-shot recon
// snapshot). That cannot tell a Sova recon that scans twice and can be shot off the wall from a
// one-off reveal, a drone that flies into the site from a dart, or a lineup a player knows by
// heart from an improvised throw. This module holds the vocabulary for those behaviours and the
// NAMED formulas that decide them from player attributes. It is pure: no clock, no RNG — callers
// pass the uniforms they drew (seed-stable, DECISION-010).
//
// Units: world units (uu, 1 m = 100 uu), milliseconds.

/** How an ability behaves after the cast (data: game-data ability-mechanics.json `mechanic`). */
export type MechanicKind = "pulse" | "scout" | "line" | "wallLine" | "hitFeedback";

/**
 * A device that lands and SCANS: Sova Recon Bolt (2 pulses), Fade Haunt (1), KAY/O ZERO/point (1,
 * suppresses). Each pulse reveals the enemies within `radiusUnits` that the device has a sightline to.
 */
export interface PulseMechanic {
  readonly kind: "pulse";
  /** Flight + activation before the first pulse (ms after the cast). */
  readonly armMs: number;
  readonly pulses: number;
  readonly pulseIntervalMs: number;
  /** How long each pulse's reveal (outline / minimap) lasts. */
  readonly revealMs: number;
  readonly radiusUnits: number;
  /** A pulse reveals only enemies the device can see (Sova, Fade) — false: through walls. */
  readonly needsSight: boolean;
  /** The device sits in the world and can be shot off before it is done. */
  readonly destroyable: boolean;
  readonly hp: number | null;
  /** KAY/O: a pulse also suppresses (ability-silence) whoever it reveals, for this long. */
  readonly suppressMs?: number;
}

/**
 * A device the caster sends somewhere and watches through: Sova Owl Drone, Skye Trailblazer, Fade
 * Prowler, Gekko Wingman. It travels the roadmap at `speedUnitsPerSec` for at most `lifeMs`, sees
 * enemies within `sightUnits` (line of sight), and may do something to the first one it reaches.
 */
export interface ScoutMechanic {
  readonly kind: "scout";
  readonly speedUnitsPerSec: number;
  readonly lifeMs: number;
  readonly sightUnits: number;
  readonly destroyable: boolean;
  readonly hp: number | null;
  /** The caster steers it (drone, dog): weapon-down for as long as it flies. */
  readonly controlled: boolean;
  /** Owl Drone marker dart: the first enemy seen is tagged (team-wide reveal) for this long. */
  readonly tagRevealMs?: number;
  /** What it does on reaching an enemy (Trailblazer concuss, Prowler nearsight, Wingman concuss). */
  readonly contact?: { readonly effect: "concuss" | "flash"; readonly radiusUnits: number; readonly durationMs: number };
}

/** A line through walls: Breach Fault Line. Concusses everyone in a strip after a charge. */
export interface LineMechanic {
  readonly kind: "line";
  readonly lengthUnits: number;
  readonly widthUnits: number;
  /** Charge + travel before the strip goes off. */
  readonly delayMs: number;
  readonly effect: "concuss";
  readonly durationMs: number;
}

/** A wall laid along a line from the caster: Viper Toxic Screen, Harbor High Tide. */
export interface WallLineMechanic {
  readonly kind: "wallLine";
  readonly lengthUnits: number;
  readonly thicknessUnits: number;
  readonly durationMs: number;
}

/**
 * A flash whose caster learns whether it hit (Skye Guiding Light: "enemy flashed"). The caster
 * gets PARTIAL information: how many and roughly where (the pop's zone), not who or exactly where.
 */
export interface HitFeedbackMechanic {
  readonly kind: "hitFeedback";
}

export type AbilityMechanic = PulseMechanic | ScoutMechanic | LineMechanic | WallLineMechanic | HitFeedbackMechanic;

/** One ability's mechanic record as committed (game-data ability-mechanics.json). */
export interface AbilityMechanicRecord {
  readonly abilityId: string;
  /** Absent → the ability keeps its static effect; only its throw (lineup / dispersion) changes. */
  readonly mechanic?: AbilityMechanic;
  /** The smoke / molly is placed on the map (Omen, Brimstone, Astra…), not bounced into place. */
  readonly mapPlaced?: boolean;
  /**
   * Catalog gaps this record fills while the mechanics are on (sourced values the PV-1 catalog
   * leaves null — e.g. Shock Bolt's radius). Never overrides a catalogued value.
   */
  readonly fill?: { readonly radiusUnits?: number; readonly durationMs?: number; readonly revealDurationMs?: number };
}

export type AbilityMechanicsTable = Readonly<Record<string, AbilityMechanicRecord>>;

/** Lineup complexity (a jump-throw / multi-bounce lineup is "hard"). */
export type LineupDifficulty = "easy" | "medium" | "hard";

/**
 * Every tunable of the mechanics, exposed as a pre-match option (MatchConfig.tuning.abilityMechanics).
 * Defaults are manual approximations that set the SHAPE of each formula (documented in
 * docs/STAT_OUTCOME_MATRIX.md §ability mechanics); nothing here is fitted to a gate metric.
 */
export interface AbilityMechanicsTuning {
  /** Utility skill s = w·agentMastery + (1−w)·utilityUsage. */
  readonly masteryWeight: number;
  /** Rasch item difficulty (skill units) of a lineup of each complexity. */
  readonly lineupDifficulty: Readonly<Record<LineupDifficulty, number>>;
  /** Rasch scale τ: how sharply knowing a lineup turns on around its difficulty. */
  readonly lineupRaschScale: number;
  /** A known lineup's dispersion at skill 0 (uu), shrinking linearly to 0 at skill 1. */
  readonly knownSigmaUnits: number;
  /** Improvised throw dispersion: base (uu) + per 1000 uu of throw distance, × (1.5 − s). */
  readonly improvSigmaBaseUnits: number;
  readonly improvSigmaPerKUnits: number;
  /** Map-placed smokes (Omen / Brimstone / Astra…) scatter this fraction of a thrown one. */
  readonly mapPlacedSigmaScale: number;
  /** A lineup can be thrown when the caster is within this of its stand point (uu). */
  readonly lineupStandReachUnits: number;
  /** A post-plant lineup hits the spike when the spike lies within this of the lineup's target (uu). */
  readonly lineupSpikeMatchUnits: number;
  /** Time-to-shoot hazard of an exposed device: λ = rate · (0.5 + gameSense) / 1.1 per second. */
  readonly destroyRatePerSec: number;
  /** An enemy farther than this from a device does not try to shoot it (uu). */
  readonly destroyRangeUnits: number;
  /** Outline reveals are noticed by teammates (minimap / outline) after this at awareness 0.6 (ms). */
  readonly outlineNoticeMs: number;
}

export const DEFAULT_MECHANICS_TUNING: AbilityMechanicsTuning = {
  masteryWeight: 0.5,
  lineupDifficulty: { easy: 0.3, medium: 0.45, hard: 0.6 },
  lineupRaschScale: 0.08,
  knownSigmaUnits: 60,
  improvSigmaBaseUnits: 90,
  improvSigmaPerKUnits: 50,
  mapPlacedSigmaScale: 0.35,
  lineupStandReachUnits: 900,
  lineupSpikeMatchUnits: 350,
  destroyRatePerSec: 0.5,
  destroyRangeUnits: 3000,
  outlineNoticeMs: 900,
};

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Utility skill: how well a player executes utility on this agent. s = w·mastery + (1−w)·usage. */
export function utilitySkill(agentMastery: number, utilityUsage: number, t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING): number {
  return clamp01(t.masteryWeight * agentMastery + (1 - t.masteryWeight) * utilityUsage);
}

/**
 * P(the player knows this lineup) — a Rasch (one-parameter logistic item-response) model:
 *   P = 1 / (1 + exp(−(s − b_difficulty) / τ))
 * A player whose skill sits at the lineup's difficulty knows it half the time.
 */
export function lineupKnownProbability(skill: number, difficulty: LineupDifficulty, t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING): number {
  const b = t.lineupDifficulty[difficulty];
  return 1 / (1 + Math.exp(-(skill - b) / t.lineupRaschScale));
}

/**
 * Landing dispersion σ (uu) of a throw — the standard deviation of an isotropic 2-D normal around
 * the intended point (so the miss distance is Rayleigh-distributed, mean σ·√(π/2)):
 *   known lineup:   σ = σ_K · (1 − s)
 *   improvised:     σ = (σ_0 + σ_1 · d/1000) · (1.5 − s)       d = throw distance (uu)
 * × mapPlacedSigmaScale when the ability is placed on the map rather than thrown.
 * Dispersion grows with distance and falls with skill (the speed–accuracy shape of Fitts' law).
 */
export function throwDispersionUnits(skill: number, distanceUnits: number, known: boolean, mapPlaced: boolean, t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING): number {
  const s = clamp01(skill);
  const sigma = known
    ? t.knownSigmaUnits * (1 - s)
    : (t.improvSigmaBaseUnits + t.improvSigmaPerKUnits * Math.max(0, distanceUnits) / 1000) * (1.5 - s);
  return sigma * (mapPlaced ? t.mapPlacedSigmaScale : 1);
}

/** Box–Muller: an isotropic 2-D normal offset of standard deviation σ from two uniforms in [0,1). */
export function gaussianOffset(u1: number, u2: number, sigma: number): { dx: number; dy: number } {
  const r = sigma * Math.sqrt(-2 * Math.log(Math.max(1e-12, 1 - u1)));
  const a = 2 * Math.PI * u2;
  return { dx: r * Math.cos(a), dy: r * Math.sin(a) };
}

/**
 * P(an enemy with a sightline shoots a device off within dtMs) — a constant-hazard (exponential
 * time-to-event) model: λ = rate · (0.5 + gameSense) / 1.1 per second, P = 1 − exp(−λ·dt).
 * A 0.6 game-sense defender takes 1/rate seconds on average to notice and shoot it.
 */
export function deviceDestroyChance(gameSense: number, dtMs: number, t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING): number {
  const lambda = (t.destroyRatePerSec * (0.5 + clamp01(gameSense))) / 1.1;
  return 1 - Math.exp(-lambda * Math.max(0, dtMs) / 1000);
}

/** Pulse times (ms after the cast) of a pulse device: armMs, armMs + interval, … */
export function pulseTimes(m: PulseMechanic): number[] {
  return Array.from({ length: Math.max(0, m.pulses) }, (_, i) => m.armMs + i * m.pulseIntervalMs);
}

/**
 * When teammates notice an outline reveal without being told (minimap / the outline itself):
 *   notice = outlineNoticeMs · (1.6 − awareness)        (awareness 0.6 → outlineNoticeMs)
 */
export function outlineNoticeMs(awareness: number, t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING): number {
  return t.outlineNoticeMs * (1.6 - clamp01(awareness));
}

/** Merge a partial override onto the defaults (pre-match options). */
export function mechanicsTuning(over?: Partial<AbilityMechanicsTuning> | null): AbilityMechanicsTuning {
  if (!over) return DEFAULT_MECHANICS_TUNING;
  return {
    ...DEFAULT_MECHANICS_TUNING,
    ...over,
    lineupDifficulty: { ...DEFAULT_MECHANICS_TUNING.lineupDifficulty, ...(over.lineupDifficulty ?? {}) },
  };
}

/** Closest point of segment ab to p (2-D, on the floor plane) and its distance. */
export function distanceToSegment2d(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const vx = b.x - a.x, vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}

/**
 * Sight occluders standing in for a wall from a to b: spheres of radius r spaced 1.6·r apart
 * (perception models a vision blocker as a sphere; a chain of them cuts every eye-line that
 * crosses the segment at body height). Returns the sphere centres.
 */
export function wallOccluderCenters(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, radius: number): Array<{ x: number; y: number; z: number }> {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(len / (1.6 * radius)));
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t + 120 });
  }
  return out;
}
