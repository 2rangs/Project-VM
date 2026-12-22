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
  /** v2: a flash's pop telegraph (the turn-away race, FT). */
  readonly flash?: { readonly telegraphMs: number; readonly nominalMs?: number };
  /** v2: charges and per-charge price (official wiki Abilities table via ability_facts.json). */
  readonly buy?: { readonly maxCharges: number; readonly costPerCharge: number; readonly freeCharges: number };
  /** v2: self-movement (dash / sprint / teleport). */
  readonly movement?: MovementSpec;
  /** v2: a trap / alarm that waits for an enemy (Killjoy bots, Cypher wire, Deadlock sensor, Chamber Trademark). */
  readonly trap?: TrapSpec;
  /** v2: a heal (Sage orb, Skye Regrowth, Reyna Devour, Phoenix Blaze/Hot Hands self heal). */
  readonly heal?: HealSpec;
  /** v2: a wall placed across a doorway (Sage Barrier Orb, Deadlock Barrier Mesh, Vyse Shear, Neon Fast Lane, Phoenix Blaze). */
  readonly barrier?: BarrierSpec;
}

/**
 * Self-movement. dash: the body covers `distanceUnits` in `durationMs` along its way (Jett Tailwind
 * 11 m / 0.45 s, Raze Blast Pack, Neon slide); sprint: run × `speedScale` for `durationMs` (Neon High
 * Gear 9.11 m/s); teleport: the body disappears and arrives at a point within `rangeUnits` after
 * `windupMs` (Omen Shrouded Step 15 m / 1.2 s, Yoru Gatecrash, Chamber Rendezvous).
 */
export interface MovementSpec {
  readonly kind: "dash" | "sprint" | "teleport";
  readonly distanceUnits?: number;
  readonly durationMs: number;
  readonly speedScale?: number;
  readonly rangeUnits?: number;
  readonly windupMs?: number;
}

/**
 * A device that waits for an enemy to come within `triggerUnits` (with sight when `needsSight`),
 * then reveals it (outline for `revealMs`) and applies `effect` for `effectMs` (slow / concuss /
 * vulnerable-as-slow). `alarmOnly`: it only tells (Cypher camera / Killjoy turret lock-on are handled
 * as a sight trigger). Lives `lifeMs` (0 = the whole round) and can be shot off (hp).
 */
export interface TrapSpec {
  readonly triggerUnits: number;
  readonly needsSight: boolean;
  readonly armMs: number;
  readonly revealMs: number;
  readonly effect: "slow" | "concuss" | "none";
  readonly effectMs: number;
  readonly hp: number | null;
  readonly lifeMs: number;
}

/** A heal: `amount` HP over `durationMs` to the caster (self) or the most hurt teammate in reach. */
export interface HealSpec {
  readonly amount: number;
  readonly durationMs: number;
  readonly target: "self" | "ally" | "allies";
  readonly rangeUnits: number;
}

/** A wall across a doorway: blocks movement AND sight (`opaque`), `hp` to shoot through, `durationMs`. */
export interface BarrierSpec {
  readonly lengthUnits: number;
  readonly durationMs: number;
  readonly hp: number | null;
  readonly opaque: boolean;
  readonly blocksMovement: boolean;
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
  // ── v2 (docs/handoff/abilities2.md) ──
  /** Flash: after the full blind the screen clears over this long (wiki Status Effect: 1 s). */
  readonly flashFadeMs: number;
  /** Share of the fade during which the player still cannot fight (linear fade → half). */
  readonly flashFadeBlindShare: number;
  /** A player who turned away from the pop is "only slightly blinded for a very brief time" (ms). */
  readonly flashTurnedBlindMs: number;
  /** Telegraph (pop warning) for a flash with no sourced value (ms). */
  readonly flashTelegraphMs: number;
  /** Concussed: extra time before the first accurate shot (fire-rate cut, no ADS, blur) (ms, at full concuss). */
  readonly concussReactionMs: number;
  /** Concussed: run speed multiplier ("severely slowed"). */
  readonly concussSpeedScale: number;
  /** A holder standing in fresh fire leaves its spot: the time it needs to re-set on the angle (ms). */
  readonly displaceResetMs: number;
  /** A dash's evasion: the shooter's tracking load, in ms of extra time to the first hit (at tracking 0.6). */
  readonly dashEvadeMs: number;
  /** Holding a smoke's edge: half-angle of the cone a holder's crosshair covers (deg, at crosshairPlacement 0.5). */
  readonly smokeWatchConeDeg: number;
  // ── flashCombat (PV9 flash-combat decoupling, docs/handoff/abilities2.md §9) ──
  /**
   * A flash blinds in full only within this half-cone of the victim's view (deg). Phoenix full-blind
   * cone maxAim 35°, Skye maxYaw 52° (ability-constants general:Flash / per-agent). Within it →
   * full nominal blind; past it the blind falls off toward the facing-away blip.
   */
  readonly flashFullConeDeg: number;
  /**
   * The facing-away floor: the share of the nominal blind a victim takes when the pop is at the edge
   * of its field of view (general:Flash facingAwayEffect "only a brief slight blind when facing
   * away"). At FOV edge the experienced blind ≈ floor·nominal (≈ flashTurnedBlindMs for a 2.25 s flash).
   */
  readonly flashFacingAwayFloor: number;
  /**
   * The distance floor: the share of the nominal blind at the flash's effective radius (general:Flash
   * distanceFalloff "long distance reduces duration, can reach zero"). 1 at the pop, falls to this at
   * the radius edge; flashes reach ~15 m (radiusUnits), Reyna's direct eye ~8.41 m.
   */
  readonly flashDistFloor: number;
  /**
   * v2 parts switched off, for ablation (pre-match option): any of "flash", "concuss", "charges",
   * "movement", "traps", "heals", "barriers", "displacement", "retake", "ults", "smokeEdge". Empty = all on.
   */
  readonly disabled: readonly string[];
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
  flashFadeMs: 1000,
  flashFadeBlindShare: 0.5,
  flashTurnedBlindMs: 250,
  flashTelegraphMs: 400,
  concussReactionMs: 400,
  concussSpeedScale: 0.5,
  displaceResetMs: 300,
  dashEvadeMs: 250,
  smokeWatchConeDeg: 12,
  flashFullConeDeg: 40,
  flashFacingAwayFloor: 0.12,
  flashDistFloor: 0.1,
  disabled: [],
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

// ── v2 formulas (docs/handoff/abilities2.md, docs/STAT_OUTCOME_MATRIX.md §8.2) ──

/**
 * FT — flash turn-away race (exponential hazard / reaction race). A flash telegraphs its pop for
 * W ms (the sourced pop windup: KAY/O 0.3 s, Breach 0.5 s, Phoenix 0.6 s …). The target turns its
 * screen away before the pop if its reaction beats W; reaction is a hazard with mean
 * RT_eff = RT · (1.6 − gameSense) (RT from the combat model's reaction skill, 140–260 ms):
 *   P(turn) = 1 − exp(−W / RT_eff)
 * gameSense 0.6, RT 200 ms, W 300 ms → 0.78. The wiki: a player who turned away is "only slightly
 * blinded for a very brief time"; one looking at it is blinded for the full duration.
 */
export function flashTurnAwayProbability(telegraphMs: number, reactionMs: number, gameSense: number): number {
  const rt = Math.max(1, reactionMs) * (1.6 - clamp01(gameSense));
  return 1 - Math.exp(-Math.max(0, telegraphMs) / rt);
}

/**
 * FB — experienced blind (ms) of one flashed player:
 *   turned away:  flashTurnedBlindMs
 *   caught:       D + flashFadeMs · flashFadeBlindShare   (full blind, then the 1 s fade until half clear)
 * With the FT race this lands the average experienced blind at ~0.6–0.75 s for a 2–2.25 s flash —
 * the band Riot measured in VCT 2023 (0.56–0.72 s, datasets/community/abilities.json
 * `flash_blind_experienced`), without fitting either constant to it.
 */
export function experiencedBlindMs(nominalMs: number, turnedAway: boolean, t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING): number {
  if (nominalMs <= 0) return 0;
  return turnedAway ? Math.min(nominalMs, t.flashTurnedBlindMs) : nominalMs + t.flashFadeMs * t.flashFadeBlindShare;
}

/**
 * flashCombat — experienced blind continuized by the geometry at the pop (PV9, docs/handoff/
 * abilities2.md §9). The binary turned/not-turned of `experiencedBlindMs` becomes a function of WHERE
 * the pop was relative to the victim's view and HOW FAR it was, so a holder looking off-angle (or far)
 * is barely blinded and a holder looking right at the pop takes it in full — which is what decouples a
 * flashed duel from a certain loss. Grounded in general:Flash (ability-constants.json):
 *   angle  — facingAwayEffect: full within ±flashFullConeDeg (Phoenix maxAim 35° / Skye maxYaw 52°),
 *            falling linearly to flashFacingAwayFloor at the field-of-view edge (`fovDeg`); past the
 *            edge the pop is not seen at all (the caller gates that, flashTargets).
 *   dist   — distanceFalloff: 1 at the pop, falling linearly to flashDistFloor at the flash's radius.
 * The fade tail (flashFadeMs · flashFadeBlindShare) scales with the same factors; the turn-away race
 * (FT) still caps it. No constant is fit to a win rate — the aggregate experienced blind is whatever
 * the sim's facing / range distribution makes it (checked against VCT flash_blind_experienced 0.56–0.72 s).
 */
export function experiencedBlindGeo(
  nominalMs: number,
  viewAngleDeg: number,
  distanceM: number,
  radiusM: number,
  fovDeg: number,
  turnedAway: boolean,
  t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING,
): number {
  if (nominalMs <= 0) return 0;
  const cone = Math.max(0, t.flashFullConeDeg);
  const fov = Math.max(cone + 1, fovDeg);
  const angle = Math.max(0, viewAngleDeg);
  const angleFactor = angle <= cone
    ? 1
    : Math.max(t.flashFacingAwayFloor, 1 - (1 - t.flashFacingAwayFloor) * ((angle - cone) / (fov - cone)));
  const r = Math.max(1, radiusM);
  const distRaw = 1 - (1 - t.flashDistFloor) * (Math.max(0, distanceM) / r);
  const distFactor = Math.max(t.flashDistFloor, Math.min(1, distRaw));
  const factor = angleFactor * distFactor;
  const blind = (nominalMs + t.flashFadeMs * t.flashFadeBlindShare) * factor;
  return turnedAway ? Math.min(blind, t.flashTurnedBlindMs) : blind;
}

/**
 * CZ — concussion in a fight: a concussed player still sees, but its fire rate is cut and it cannot
 * ADS (wiki Status Effect). Its first accurate shot comes later by the remaining concuss share:
 *   extra = concussReactionMs · min(1, remaining / 1000) · (1.3 − composure·0.5)
 * (a composed player fights through it a little better). 0 when not concussed.
 */
export function concussPenaltyMs(remainingMs: number, composure: number, t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING): number {
  if (remainingMs <= 0) return 0;
  return t.concussReactionMs * Math.min(1, remainingMs / 1000) * (1.3 - 0.5 * clamp01(composure));
}

/**
 * DS — displacement by area denial: a holder whose spot is covered by fresh fire / a slow field must
 * step off it. It loses the held angle (no pre-aim, it is the one moving) and needs
 *   reset = displaceResetMs · (1.4 − positioning·0.8)
 * to be set again on a new spot (good positioning knows the next spot). Returns the reset time.
 */
export function displacementResetMs(positioning: number, t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING): number {
  return t.displaceResetMs * (1.4 - 0.8 * clamp01(positioning));
}

/**
 * DE — dash evasion: a dashing body (Jett Tailwind 11 m in 0.45 s ≈ 24 m/s, Raze satchel, Neon slide)
 * crosses the shooter's screen faster than it can track. Extra time to the shooter's first hit:
 *   extra = dashEvadeMs · (1.6 − tracking)
 * while the dash is in progress (the shooter's tracking skill, 0–1).
 */
/**
 * SW — smoke-edge watch cone. A holder sees a pusher come out of a smoke before the pusher sees it
 * only when the exit point is inside the holder's crosshair cone — not anywhere in its field of view:
 * a 4.5 m smoke 10 m away spans ±24°, and a crosshair covers a slice of that.
 *   coneHalf = smokeWatchConeDeg · (0.5 + crosshairPlacement)   (deg)
 */
export function smokeWatchConeRad(crosshairPlacement: number, t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING): number {
  return (t.smokeWatchConeDeg * (0.5 + clamp01(crosshairPlacement)) * Math.PI) / 180;
}

export function dashEvadeMs(shooterTracking: number, t: AbilityMechanicsTuning = DEFAULT_MECHANICS_TUNING): number {
  return t.dashEvadeMs * (1.6 - clamp01(shooterTracking));
}

/**
 * CB — charges bought this round (per-round buy). The free charges (the signature's one free charge
 * every round; all of an ability whose wiki price is 0) always come; the credits the economy set
 * aside for utility (`PlayerBuy.utility`) buy the rest one charge at a time — one of every ability
 * first (by role value: flash, smoke, fire / slow, recon, the rest; then the cheaper), then the second charges — so a pistol-round 400 buys one flash, not the
 * whole kit, and a full kit buys every charge.
 */
export function boughtCharges(kit: ReadonlyArray<{ readonly abilityId: string; readonly maxCharges: number; readonly costPerCharge: number; readonly freeCharges: number; readonly rank?: number }>, credits: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const k of kit) out.set(k.abilityId, k.costPerCharge <= 0 ? k.maxCharges : Math.min(k.maxCharges, k.freeCharges));
  let left = Math.max(0, credits);
  // what a player buys first: the lower rank (flash < smoke < fire/slow < recon < the rest), then the cheaper
  const paid = kit.filter((k) => k.costPerCharge > 0).slice().sort((a, b) => (a.rank ?? 9) - (b.rank ?? 9) || a.costPerCharge - b.costPerCharge || (a.abilityId < b.abilityId ? -1 : 1));
  const maxRound = paid.reduce((m, k) => Math.max(m, k.maxCharges), 0);
  for (let round = 1; round <= maxRound; round++) {
    for (const k of paid) {
      if ((out.get(k.abilityId) ?? 0) >= Math.min(k.maxCharges, round)) continue;
      if (left + 1e-9 < k.costPerCharge) continue;
      left -= k.costPerCharge;
      out.set(k.abilityId, (out.get(k.abilityId) ?? 0) + 1);
    }
  }
  return out;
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
