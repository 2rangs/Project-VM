// PROJECT V — deriving PlayerHumanity from committed data.
//
// HONEST DATA LIMIT: our data has NO per-agent play counts. `agent-pools.json` provenance:
// "there are no per-agent or per-map counts". The raw VCT Reference source is gitignored (not
// committed). So we do NOT invent per-agent playtime. agentMastery is a PRIOR from signals that
// DO exist — pool membership, role congruence, total experience, pool breadth — and can be
// OVERRIDDEN by an explicit per-agent mastery map (career mode: the mastery the manager actually
// builds by training/assigning). Nothing here is fitted to a target output.

import { NEUTRAL_HUMANITY, type PlayerHumanity } from "./types.js";

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Normalise an agent/role name for comparison ("kay-o" / "kayo" / "KAY/O" → "kayo"). */
export const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** [0,1] attribute values (already scaled); any may be null when the stat is unrated. */
export interface HumanityAttrs {
  readonly aim?: number | null;
  readonly firstBulletAccuracy?: number | null;
  /** The engine's game-sense proxy (impact). */
  readonly gameSense?: number | null;
  /** entryAggression. */
  readonly aggression?: number | null;
  readonly clutch?: number | null;
  readonly consistency?: number | null;
}

export interface HumanityInput {
  /** The agent this player is assigned for the match (e.g. the comp slot's agent). */
  readonly assignedAgent: string;
  /** The assigned agent's role (game-data agents.json `role`), for role congruence. */
  readonly assignedAgentRole?: string | null;
  /** The player's own primary role (game-data player `role`). */
  readonly playerRole?: string | null;
  /** Agents the player has ever played (flat list; no counts). Names in any spelling. */
  readonly agentPool?: readonly string[];
  /** Total maps in the sample — the only experience signal we have (not per-agent). */
  readonly maps?: number | null;
  /** The ratings `lowSample` flag (few maps → estimates near average). */
  readonly lowSample?: boolean;
  /** Whether the player has real ratings at all; false → neutral everything. */
  readonly hasRatings?: boolean;
  readonly attrs?: HumanityAttrs;
  /**
   * Career mode: explicit per-agent mastery in [0,1], keyed by agent name (any spelling). When it
   * has the assigned agent, it WINS over the derived prior. This is how a manager's training and
   * assignment build real, tracked mastery over a season.
   */
  readonly agentMasteryOverride?: Readonly<Record<string, number>>;
}

// ---- tunables (manual-approx priors; bounded, documented, NOT fitted to sim outputs) ----

/** Experience factor from total maps: a floor of 0.6 at 0 maps rising to 1.0 by ~120 maps. */
export function experienceFactor(maps: number | null | undefined, lowSample?: boolean): number {
  const m = typeof maps === "number" && maps > 0 ? maps : 0;
  const base = 0.6 + 0.4 * clamp01(m / 120);
  return lowSample ? Math.min(base, 0.8) : base;
}

const MASTERY_IN_POOL = 0.9;      // an in-pool, role-matched agent with full experience
const MASTERY_OFF_POOL = 0.5;     // an agent never seen in the player's pool
const ROLE_MISMATCH_PENALTY = 0.1; // in-pool but off the player's primary role
const OFF_POOL_ROLE_BONUS = 0.1;   // off-pool but at least the right role (plausible pickup)
const WIDE_POOL = 7;               // pools this large read as flex → slightly shallower per agent
const WIDE_POOL_PENALTY = 0.06;

/**
 * agentMastery prior from the signals we actually have. Override wins when present.
 *   in-pool:  MASTERY_IN_POOL · experience − (role mismatch?) − (wide pool?)
 *   off-pool: MASTERY_OFF_POOL · experience + (role matches? OFF_POOL_ROLE_BONUS)
 */
export function deriveAgentMastery(input: HumanityInput): number {
  const over = input.agentMasteryOverride?.[input.assignedAgent] ?? input.agentMasteryOverride?.[normName(input.assignedAgent)];
  if (typeof over === "number") return clamp01(over);
  if (input.hasRatings === false) return NEUTRAL_HUMANITY.agentMastery;

  const ex = experienceFactor(input.maps, input.lowSample);
  // Pool UNKNOWN (undefined) ≠ pool KNOWN-but-agent-absent. We only apply the off-pool penalty when
  // we actually have the player's pool; with no pool data we cannot claim they are off-agent.
  if (input.agentPool === undefined) return NEUTRAL_HUMANITY.agentMastery;
  const assigned = normName(input.assignedAgent);
  const pool = input.agentPool.map(normName);
  const inPool = pool.includes(assigned);
  const roleMatch = input.assignedAgentRole != null && input.playerRole != null
    && normName(input.assignedAgentRole) === normName(input.playerRole);

  if (inPool) {
    let m = MASTERY_IN_POOL * ex;
    if (!roleMatch && input.playerRole != null && input.assignedAgentRole != null) m -= ROLE_MISMATCH_PENALTY;
    if (pool.length >= WIDE_POOL) m -= WIDE_POOL_PENALTY;
    return clamp01(m);
  }
  let m = MASTERY_OFF_POOL * ex;
  if (roleMatch) m += OFF_POOL_ROLE_BONUS;
  return clamp01(m);
}

/**
 * shotReliance: how far the player's gun outstrips their utility/game-reading, plus aggression.
 * Centered at 0.5 (neutral). aimEdge = mean(aim, firstBulletAccuracy) − gameSense.
 */
export function deriveShotReliance(input: HumanityInput): number {
  if (input.hasRatings === false) return NEUTRAL_HUMANITY.shotReliance;
  const a = input.attrs ?? {};
  const aim = a.aim ?? 0.6;
  const fba = a.firstBulletAccuracy ?? aim;
  const gameSense = a.gameSense ?? 0.6;
  const aggression = a.aggression ?? 0.5;
  const aimEdge = (aim + fba) / 2 - gameSense;        // [-1,1], usually small
  return clamp01(0.5 + 0.6 * aimEdge + 0.3 * (aggression - 0.5));
}

/** composure: clutch + consistency + experience. Centered ~0.6 at neutral stats. */
export function deriveComposure(input: HumanityInput): number {
  if (input.hasRatings === false) return NEUTRAL_HUMANITY.composure;
  const a = input.attrs ?? {};
  const clutch = a.clutch ?? 0.6;
  const consistency = a.consistency ?? 0.6;
  const ex = experienceFactor(input.maps, input.lowSample);
  return clamp01(0.5 * clutch + 0.25 * consistency + 0.25 * ex);
}

/** Full PlayerHumanity from one player's inputs. */
export function deriveHumanity(input: HumanityInput): PlayerHumanity {
  return {
    agentMastery: deriveAgentMastery(input),
    shotReliance: deriveShotReliance(input),
    composure: deriveComposure(input),
  };
}
