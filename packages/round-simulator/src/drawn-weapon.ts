/**
 * Drawn weapon: what a player has in hand while moving — the gun or the knife — and what that costs.
 *
 * Mechanism (docs/ENGINE_TRUTH.md §13, docs/STAT_OUTCOME_MATRIX.md):
 *  - A body runs fastest with the knife out. With a gun up it runs at a share of that speed that
 *    depends on the gun's class (a rifle is heavier in the hands than a pistol, a sniper heavier still).
 *  - Raising the gun takes its equip time. A player who meets an enemy with the knife out — or while
 *    the gun is still coming up — owes the rest of that time before the first shot.
 *  - So the knife is a bet on time: it is worth holding exactly while the soonest the player can be in
 *    an enemy's sights is further away than the gun takes to raise, plus a safety margin. That moment
 *    is estimated from what the player's side can know: where it believes enemies are, and everywhere
 *    an enemy could have reached by now from behind its barrier (firstSightMs, minimised over zones).
 *  - The estimate is the player's, not the truth: its relative error shrinks with game sense. A sharp
 *    player keeps the knife out right up to the line and is rarely caught; a careless one either puts
 *    it away early (arriving later) or late (caught mid-draw).
 *
 * Pure: no RNG stream is consumed (the misjudgement uses a hash of seed / player / decision slot), so
 * turning the model on changes outcomes only through the mechanism itself.
 */
import type { WeaponCategory } from "@pv/combat-engine";

export interface DrawnWeaponParams {
  /**
   * Run speed with the gun up, as a share of the knife-out speed, by weapon category. Hand-set
   * approximations of the game's values (rifles ≈ 0.80, short guns ≈ 0.85, snipers / heavies ≈ 0.76) —
   * not catalog data; verify before relying on a specific gun.
   */
  readonly carrySpeed: Readonly<Record<WeaponCategory, number>>;
  /**
   * Knife-out run speed as a multiple of the executor's run speed; a gun up runs at this × its class's
   * share. The engine's other constants were fitted with every body at ONE speed, which therefore stood
   * for the blend of knife and gun travel. The default keeps that blend where it was fitted: the mean
   * of the knife speed and the rifle speed equals the executor's speed, k·(1 + 0.8)/2 = 1 → k = 10/9
   * (knife +11 %, rifle −11 % around it; their ratio is the game's 0.8). With k = 1 (the executor's
   * 675 uu/s taken literally as the knife speed) every gun carrier is slower than the fitted speed and
   * the attack loses about ten points of win rate — ENGINE_TRUTH §13.
   */
  readonly knifeSpeed: number;
  /** Safety margin (ms) a player wants on top of the equip time before trusting the knife. */
  readonly marginMs: number;
  /** A believed threat at or above this level counts as a place an enemy may come from. */
  readonly threatLevel: number;
  /** Relative error of the closing-time estimate at game sense 0 (scales with 1 − gameSense). */
  readonly misjudge: number;
  /** Once the gun is up, the knife comes back out only when the estimate clears the bar by this factor. */
  readonly hysteresis: number;
}

export const DEFAULT_DRAWN_WEAPON: DrawnWeaponParams = {
  carrySpeed: { Melee: 1, Sidearms: 0.85, SMGs: 0.85, Shotguns: 0.8, Rifles: 0.8, Snipers: 0.76, Heavy: 0.76 },
  knifeSpeed: 10 / 9,
  marginMs: 600,
  threatLevel: 0.2,
  misjudge: 0.5,
  hysteresis: 1.25,
};

/**
 * Soonest a player can be in an enemy's sights from ONE place the enemy might stand (ms):
 *
 *     max( myMsToItsSight, enemyMsToThatPlace )
 *
 * `myMsToItsSight` is the player's run time to the nearest floor a holder there sees (0 when already
 * on it); `enemyMsToThatPlace` is how much longer the enemy needs to get there (≤ 0: it may be holding
 * it already). The round's estimate is the minimum of this over every place — which covers both a
 * runner coming at the player and a holder the player is walking into.
 */
export function firstSightMs(myMsToItsSight: number, enemyMsToThatPlace: number): number {
  return Math.max(0, myMsToItsSight, enemyMsToThatPlace);
}

/** The player's own estimate of a closing time: the truth, off by an error that shrinks with game sense. `u` ∈ [0, 1). */
export function perceivedContactMs(trueMs: number, gameSense: number, u: number, misjudge: number): number {
  const sense = Math.min(1, Math.max(0, gameSense));
  return Math.max(0, trueMs * (1 + misjudge * (1 - sense) * (2 * u - 1)));
}

/** Break-even: the knife is worth it while the enemy is further away (in time) than the gun takes to raise, plus the margin. */
export function knifeWorthIt(contactMs: number, equipMs: number, marginMs: number): boolean {
  return contactMs > equipMs + marginMs;
}

/** Deterministic uniform [0, 1) from integers — a misjudgement that never touches the simulation's RNG stream. */
export function hashUnit(seed: number, a: number, b: number): number {
  let h = (seed | 0) ^ Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface DrawnDecisionInput {
  /** Flat-out running along a route (a walker or a stander keeps the gun up). */
  readonly running: boolean;
  /** Soonest an enemy can appear by the side's belief (ms); Infinity when nothing can reach. */
  readonly contactMs: number;
  readonly equipMs: number;
  readonly gameSense: number;
  /** Uniform [0, 1) for this player's current decision slot. */
  readonly u: number;
  readonly nowMs: number;
}

/** Per-round state of what each player holds. */
export class DrawnWeapons {
  private readonly state = new Map<string, { knife: boolean; gunReadyAtMs: number }>();
  /** Report-only: ticks spent knife-out, draws, and contacts that owed equip time. */
  readonly tally = { knifeTicks: 0, draws: 0, caught: 0, debtMs: 0, caughtAttack: 0, caughtDefense: 0, caughtKnifeOut: 0 };

  constructor(readonly params: DrawnWeaponParams = DEFAULT_DRAWN_WEAPON) {}

  private of(id: string): { knife: boolean; gunReadyAtMs: number } {
    let s = this.state.get(id);
    if (!s) { s = { knife: false, gunReadyAtMs: 0 }; this.state.set(id, s); }
    return s;
  }

  isKnifeOut(id: string): boolean { return this.state.get(id)?.knife === true; }

  /** Run-speed share for what the player holds now (1 with the knife out). */
  speedScale(id: string, category: WeaponCategory): number {
    return this.params.knifeSpeed * (this.isKnifeOut(id) ? 1 : this.params.carrySpeed[category] ?? 1);
  }

  /** Decide what to hold this tick. Returns true while the knife is out. */
  decide(id: string, i: DrawnDecisionInput): boolean {
    const s = this.of(id);
    const est = perceivedContactMs(i.contactMs, i.gameSense, i.u, this.params.misjudge);
    const bar = i.equipMs + this.params.marginMs;
    if (s.knife) {
      if (!i.running || !knifeWorthIt(est, i.equipMs, this.params.marginMs)) this.raise(id, i.equipMs, i.nowMs);
    } else if (i.running && i.nowMs >= s.gunReadyAtMs && est > bar * this.params.hysteresis) {
      s.knife = true; this.tally.draws += 1;
    }
    if (s.knife) this.tally.knifeTicks += 1;
    return s.knife;
  }

  /** Put the knife away: the gun is ready after its equip time. No-op with the gun already up. */
  raise(id: string, equipMs: number, nowMs: number): void {
    const s = this.of(id);
    if (!s.knife) return;
    s.knife = false; s.gunReadyAtMs = nowMs + equipMs;
  }

  /**
   * Contact: the time this player still owes before the gun can fire (0 with the gun up and ready).
   * Meeting an enemy with the knife out starts the draw now and owes all of it.
   */
  contactDebtMs(id: string, equipMs: number, nowMs: number, side?: "attack" | "defense"): number {
    const s = this.of(id);
    const knifeOut = s.knife;
    if (s.knife) this.raise(id, equipMs, nowMs);
    const debt = Math.max(0, s.gunReadyAtMs - nowMs);
    if (debt > 0) {
      this.tally.caught += 1; this.tally.debtMs += debt;
      if (knifeOut) this.tally.caughtKnifeOut += 1;
      if (side === "attack") this.tally.caughtAttack += 1; else if (side === "defense") this.tally.caughtDefense += 1;
    }
    return debt;
  }
}
