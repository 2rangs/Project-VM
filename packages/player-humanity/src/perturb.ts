// PROJECT V — the deterministic effects humanity drives.
//
// Two kinds of output:
//  1. CAST perturbations (agent mastery): pure functions the round-simulator calls in the cast
//     block, each taking the already-seeded uniform `u ∈ [0,1)` (deriveSeed(cfg.seed, 'hum:...')),
//     so the same seed reproduces the same result (DECISION-010).
//  2. DECISION adjustments (shot reliance, composure): small shifts the match-runner applies to the
//     per-player PlayerProfile and round-form consistency that the engine ALREADY threads — so shot
//     reliance and pressure reach the default (abilities-off) path through the existing
//     aggression / discipline / consistency machinery, with NO change to the team / decision engines.
//
// Magnitudes are BOUNDED and scale with the player's deficiency so a competent player (high mastery,
// neutral reliance, high composure) is perturbed ≈ 0. Constants are manual-approx priors grounded in
// map / engine scale, never fitted to a target metric.

import type { PlayerHumanity } from "./types.js";

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const sq = (x: number): number => x * x;
/** Deficiency d = 1 − mastery, clamped. d² makes high-mastery perturbation negligible. */
const deficiency = (mastery: number): number => clamp01(1 - mastery);
/** How far above neutral a reliance/one-sided value sits, in [0,1] (0.5 → 0, 1.0 → 1). */
const above = (v: number): number => clamp01((v - 0.5) * 2);

// ---- agent mastery → cast quality (bounds grounded in engine scale) ----

/** A smoke's radius is 400uu; a bad cast is up to ~half that off, leaving a gap. */
export const MAX_CAST_ERROR_UNITS = 220;
/** A thrown lineup (post-plant onto the spike) misses by up to this. */
export const MAX_LINEUP_ERROR_UNITS = 180;
/** Max chance a low-mastery player simply forgets / mistimes the cast this decision step. */
export const MAX_FORGET_PROB = 0.08;
/** Max chance a flash also catches a teammate. KEPT LOW: a flash is near-certain-loss in a duel. */
export const MAX_FRIENDLY_FLASH_PROB = 0.1;
/** Max extra windup (fumbled equip/throw) on a low-mastery cast (ms). */
export const MAX_WINDUP_PENALTY_MS = 250;

/** Lateral position error (uu) for a placed effect (smoke/molly/wall). 0 for high mastery. */
export function castPositionErrorUnits(h: PlayerHumanity, u: number): number {
  return MAX_CAST_ERROR_UNITS * sq(deficiency(h.agentMastery)) * u;
}

/** Position error (uu) for a post-plant lineup onto the spike. */
export function lineupErrorUnits(h: PlayerHumanity, u: number): number {
  return MAX_LINEUP_ERROR_UNITS * sq(deficiency(h.agentMastery)) * u;
}

/** Whether a low-mastery player forgets / mistimes the cast at this decision step (skips it). */
export function forgetsCast(h: PlayerHumanity, u: number): boolean {
  return u < MAX_FORGET_PROB * sq(deficiency(h.agentMastery));
}

/** Whether this flash also catches a teammate (caller decides which ally is in the blast). */
export function flashCatchesTeammate(h: PlayerHumanity, u: number): boolean {
  return u < MAX_FRIENDLY_FLASH_PROB * sq(deficiency(h.agentMastery));
}

/** Extra windup (ms) a fumbled cast adds to weapon-busy time. */
export function castWindupPenaltyMs(h: PlayerHumanity): number {
  return MAX_WINDUP_PENALTY_MS * deficiency(h.agentMastery);
}

// ---- shot reliance → decision profile (delivered through the existing PlayerProfile) ----

/** Max aggression added for a fully shot-reliant player (peeks more, breaks holds more). */
export const SHOT_AGGRESSION_SHIFT = 0.2;
/** Max discipline removed for a fully shot-reliant player (follows the setup less). */
export const SHOT_DISCIPLINE_SHIFT = 0.15;

/**
 * The shift a shot-reliant player's PlayerProfile takes: more aggression, less discipline. The
 * engine already routes aggression/discipline through throws() (dry-peek-alone hazard), the
 * peek-vs-hold weighting and the IGL ordering, so this makes the player reach for the gun — dry
 * peeks, saved utility, re-peeks — precisely in the spots those decisions are made. 0 at neutral
 * reliance (0.5), so humanity-on with a neutral roster is unchanged.
 */
export function shotProfileShift(h: PlayerHumanity): { readonly aggression: number; readonly discipline: number } {
  const a = above(h.shotReliance);
  return { aggression: SHOT_AGGRESSION_SHIFT * a, discipline: -SHOT_DISCIPLINE_SHIFT * a };
}

// ---- composure → pressure-round nerve (delivered through the existing form nerve) ----
//
// "압박 속 실수" is a NARROW drama spike (user: 좁은 드라마 스파이크), so it bites only on PRESSURE
// rounds (match point / overtime), not every round. The round-form model already applies a
// clutch-driven nerve on those rounds; a low-composure player's effective clutch is pulled down so
// the nerve hits them harder — a composed player is unaffected.

/** The most a composure-0 player's clutch is pulled down for the pressure-round nerve. */
export const MAX_PRESSURE_CLUTCH_PENALTY = 0.35;

/**
 * How far to lower a player's effective clutch for the pressure-round form nerve, from composure.
 * 0 at composure ≥ ~0.8 (the composed are steady); grows with the shortfall below that. Caller
 * applies it only on pressure rounds, so normal rounds are untouched (no broad variance change).
 */
export function pressureClutchPenalty(h: PlayerHumanity): number {
  const COMPOSED = 0.8; // at/above this, no nerve penalty
  const shortfall = clamp01((COMPOSED - h.composure) / COMPOSED);
  return MAX_PRESSURE_CLUTCH_PENALTY * shortfall;
}
