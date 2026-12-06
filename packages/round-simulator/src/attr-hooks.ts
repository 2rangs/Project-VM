/**
 * Attribute hooks (ENG-3 part 2 / ENG-7; docs/STAT_OUTCOME_MATRIX.md "Attribute hooks").
 *
 * One named engine term per attribute that used to be read nowhere. Every term is centred on the
 * league-average rating 0.6 (TRAIT_BASELINE): a 0.6 player plays exactly as before the hook, so the
 * validated means hold and only the spread between players moves. Off unless SimConfig.attrHooks is
 * set (MatchConfig.tuning.attrHooks); off is byte-identical.
 *
 *   positioning   cover:      behindCover(holder) = coverPerPoint · (positioning − 0.6)
 *                 off-angle:  Δ = offAngleMsPerPoint · (positioning − 0.6) between a holder and a
 *                             peeker — Δ > 0 delays the peeker (it clears the common spot first),
 *                             Δ < 0 delays the holder (its spot was pre-aimed)
 *   lurking       quiet approach of the designated lurker: LURK_QUIET_UNITS · (1 + lurkQuietPerPoint · (lurking − 0.6))
 *                 (lurker designation and the anchoring throw term are in team-engine: assignRoles / throwChance)
 *   utilityUsage  effect radius of a thrown/placed ability × (1 + utilityRadiusPerPoint · (utilityUsage − 0.6))
 *   agentMastery  cast windup (weapon-down time) × (1 − masteryWindupPerPoint · (agentMastery − 0.6))
 *   weaponControl spray decay; crosshairPlacement + vertical angle → leg share; movement → counter-strafe
 *                 (combat-engine AttrCombatTerms, filled from `combat` below)
 */
import type { AttrCombatTerms, CombatCalibration } from "@pv/combat-engine";
import { TRAIT_BASELINE, type TacticalTraits } from "./types.js";

export interface AttrHookParams {
  /** positioning → cover of a stationary holder (behindCover per rating point). */
  readonly coverPerPoint: number;
  /** positioning → off-angle reaction shift between holder and peeker (ms per rating point). */
  readonly offAngleMsPerPoint: number;
  /** lurking → length of the lurker's quiet (walked) approach (share per rating point). */
  readonly lurkQuietPerPoint: number;
  /** utilityUsage → effect radius (share per rating point). */
  readonly utilityRadiusPerPoint: number;
  /** agentMastery → cast windup (share per rating point, faster when higher). */
  readonly masteryWindupPerPoint: number;
  /** Duel terms (weaponControl spray, leg share, counter-strafe). */
  readonly combat: AttrCombatTerms;
}

export const DEFAULT_ATTR_HOOKS: AttrHookParams = {
  coverPerPoint: 0.5,
  offAngleMsPerPoint: 250,
  lurkQuietPerPoint: 2,
  utilityRadiusPerPoint: 0.5,
  masteryWindupPerPoint: 0.75,
  combat: {
    spray: { perPoint: 0.6, freeShots: 3, rampShots: 5, minFireRate: 6 },
    legs: { base: 0.15, perPoint: 0.25, perPitchDeg: 0.002 },
    counterStrafe: { decelMps2: 34, runMps: 5.4, walkMps: 2.97, perPoint: 1.5 },
  },
};

/** SimConfig.attrHooks → the parameters in force, or null when off. `true` = the defaults. */
export function resolveAttrHooks(cfg: boolean | Partial<AttrHookParams> | undefined): AttrHookParams | null {
  if (!cfg) return null;
  if (cfg === true) return DEFAULT_ATTR_HOOKS;
  return { ...DEFAULT_ATTR_HOOKS, ...cfg, combat: { ...DEFAULT_ATTR_HOOKS.combat, ...(cfg.combat ?? {}) } };
}

/** The combat calibration with the duel attribute terms merged in (unchanged when hooks are off). */
export function withAttrCombat(cal: CombatCalibration | undefined, hooks: AttrHookParams | null): CombatCalibration | undefined {
  if (!hooks) return cal;
  return { ...(cal ?? {}), attr: { ...hooks.combat, ...(cal?.attr ?? {}) } };
}

const rating = (v: number | undefined) => v ?? TRAIT_BASELINE;

/** positioning → behindCover for a stationary holder (0 at 0.6, negative = exposed spot). */
export function coverOf(traits: TacticalTraits | undefined, h: AttrHookParams): number {
  return h.coverPerPoint * (rating(traits?.positioning) - TRAIT_BASELINE);
}

/**
 * positioning → off-angle: the extra reaction ms of [peeker, holder]. A holder above average sits
 * off the spot the peeker clears first (the peeker reacts late); below average it holds the common
 * angle the peeker pre-aims (the holder reacts late). Exactly one side pays; 0.6 → [0, 0].
 */
export function offAngleMs(holder: TacticalTraits | undefined, h: AttrHookParams): { readonly peekerMs: number; readonly holderMs: number } {
  const d = h.offAngleMsPerPoint * (rating(holder?.positioning) - TRAIT_BASELINE);
  return d >= 0 ? { peekerMs: d, holderMs: 0 } : { peekerMs: 0, holderMs: -d };
}

/** lurking → how far (uu) the lurker walks the last stretch quietly. */
export function lurkQuietUnits(baseUnits: number, traits: TacticalTraits | undefined, h: AttrHookParams): number {
  return Math.max(0, baseUnits * (1 + h.lurkQuietPerPoint * (rating(traits?.lurking) - TRAIT_BASELINE)));
}

/** utilityUsage → effect-radius multiplier. */
export function utilityRadiusScale(traits: TacticalTraits | undefined, h: AttrHookParams): number {
  return Math.max(0.5, 1 + h.utilityRadiusPerPoint * (rating(traits?.utilityUsage) - TRAIT_BASELINE));
}

/** agentMastery → cast-windup multiplier (faster with mastery). */
export function masteryWindupScale(traits: TacticalTraits | undefined, h: AttrHookParams): number {
  return Math.max(0.4, 1 - h.masteryWindupPerPoint * (rating(traits?.agentMastery) - TRAIT_BASELINE));
}
