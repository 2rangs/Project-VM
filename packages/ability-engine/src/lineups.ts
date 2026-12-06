// PROJECT V — the lineup library: named, known setups per map / site / side (a Sova recon from A
// Lobby onto the back of A site, an Omen smoke on Heaven, a post-plant molly onto the default plant).
//
// Data: packages/game-data/data/lineups.json (generated from datasets/community/lineups.json by
// tools/lineups/resolve-lineups.mts; positions are OUR derived map coordinates, uu). A player who
// knows a lineup throws it precisely from its stand point; one who does not improvises (mechanics.ts
// throwDispersionUnits). This module only describes and SELECTS lineups — it draws nothing.

import type { Vec3 } from "./types.js";
import type { LineupDifficulty } from "./mechanics.js";

export type LineupPurpose =
  | "entry-info" | "retake-info" | "execute-smoke" | "retake-smoke" | "post-plant-deny"
  | "delay" | "setup-trap" | "flank-watch" | "clear-angle" | "wall-cut";

export interface LineupPoint {
  /** Our zone id (datasets/spatial/<map> navgraph). */
  readonly zone: string;
  /** Our map coordinates (uu), on the floor (a roadmap node of the zone). */
  readonly position: Vec3;
}

export interface Lineup {
  readonly id: string;
  readonly map: string;
  readonly agent: string;
  readonly abilityId: string;
  readonly side: "attack" | "defense";
  readonly site: string;
  readonly purpose: LineupPurpose;
  readonly roundPhase: string;
  readonly stand: LineupPoint;
  readonly target: LineupPoint;
  /** Wall lines: where the wall ends (it runs stand → wallEnd). */
  readonly wallEnd?: LineupPoint;
  readonly difficulty: LineupDifficulty;
  /** Zones it reveals / blocks / denies. */
  readonly covers: readonly string[];
  readonly confidence: "high" | "med" | "low";
}

/** Lineups of one map. */
export type LineupLibrary = readonly Lineup[];

/** Ability ids are "<agent-slug>:<slot>"; KAY/O is spelt "kay-o" in game-data and "kayo" elsewhere. */
export function sameAbility(a: string, b: string): boolean {
  const n = (s: string) => s.toLowerCase().replace(/^kay-?o:/, "kayo:");
  return n(a) === n(b);
}

export interface LineupQuery {
  readonly abilityId: string;
  readonly side: "attack" | "defense";
  /** The zone the cast is aimed at. */
  readonly targetZone: string;
  /** Where the caster stands now. */
  readonly from: Vec3;
  readonly fromZone: string;
  /** Prefer these purposes (e.g. post-plant-deny after the plant). */
  readonly purposes?: readonly LineupPurpose[];
}

const PLANTED_PURPOSES: ReadonlySet<LineupPurpose> = new Set(["post-plant-deny"]);

/**
 * The lineup a caster would use for this cast: same ability and side, aimed at the target zone (its
 * target lies in it, or it covers it). Among those, a purpose the caller prefers first, then the one
 * whose stand point is nearest the caster. Deterministic (ties by id). null → no known setup.
 */
export function pickLineup(lib: LineupLibrary, q: LineupQuery): { lineup: Lineup; standDistanceUnits: number; inStandZone: boolean } | null {
  let best: { lineup: Lineup; standDistanceUnits: number; inStandZone: boolean; rank: number } | null = null;
  for (const l of lib) {
    if (l.side !== q.side || !sameAbility(l.abilityId, q.abilityId)) continue;
    if (l.target.zone !== q.targetZone && !l.covers.includes(q.targetZone)) continue;
    // a post-plant lineup is only for after the plant, and after the plant only those are wanted
    const wantsPlanted = !!q.purposes?.some((p) => PLANTED_PURPOSES.has(p));
    if (PLANTED_PURPOSES.has(l.purpose) !== wantsPlanted) continue;
    const d = Math.hypot(l.stand.position.x - q.from.x, l.stand.position.y - q.from.y);
    const inStandZone = l.stand.zone === q.fromZone;
    const rank = (q.purposes && q.purposes.includes(l.purpose) ? 0 : 1) * 1e7 + (l.target.zone === q.targetZone ? 0 : 5e6) + (inStandZone ? 0 : 1e6) + d;
    if (!best || rank < best.rank || (rank === best.rank && l.id < best.lineup.id)) best = { lineup: l, standDistanceUnits: d, inStandZone, rank };
  }
  return best ? { lineup: best.lineup, standDistanceUnits: best.standDistanceUnits, inStandZone: best.inStandZone } : null;
}
