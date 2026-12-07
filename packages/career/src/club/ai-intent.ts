// AI club intent: every AI club builds its roster with a plan, so the world evolves over seasons.
//
//   strategy   contend   reputation ≥ contendRep        buys the best player now
//              develop   reputation ≤ developRep        buys youth with headroom (PA − CA), cheap
//              balanced  otherwise                      a bit of both
//   frugal     balance < 0 → free agents only (no fees)
//   needs      roles missing from the starting five (duelist / initiator / controller / sentinel)
//   meta       one role the season's meta favours (seeded per season): a small bonus
//   ageing     a starter aged ≥ agingAge counts as a soft need (younger replacements score higher)
//
// Candidate score (scout estimate):
//   s = CA + needBonus·[role needed] + metaBonus·[meta role] + youth · max(0, PA − CA)·[age ≤ youthAge]
//       − agePenalty·[age ≥ agingAge]
//   youth = youthDevelop (develop) / youthBalanced (balanced) / 0 (contend)
// Upgrade test (who may be bought at all): CA ≥ weakest starter + aiUpgradeMargin − needRelief·[needed]
//   − listedRelief·[on the manager's transfer list]; a develop club also takes a prospect
//   (age ≤ youthAge) whose PA beats the weakest starter by prospectGap while CA is within prospectFloor.
import { ROLES, type Role, type World, type WorldPlayer } from "../model.ts";
import { streamFor } from "../rng.ts";
import { SEASON_MODEL } from "../season.ts";
import type { AbilityEstimate } from "../scouting.ts";
import { reputations } from "./market.ts";

export const AI_INTENT_MODEL = {
  contendRep: 0.7,
  developRep: 0.35,
  needBonus: 0.02,
  metaBonus: 0.008,
  youthDevelop: 0.4,
  youthBalanced: 0.2,
  youthAge: 22,
  agingAge: 29,
  agePenalty: 0.01,
  needRelief: 0.02,
  listedRelief: 0.015,
  prospectGap: 0.04,
  prospectFloor: 0.03,
} as const;

const I = AI_INTENT_MODEL;

/** Off = the pre-intent AI market (best CA upgrade, no needs / youth / frugality): the headless sim's baseline. */
export const AI_INTENT_SWITCH = { enabled: true };

export type AiStrategy = "contend" | "develop" | "balanced";

export interface AiIntent {
  readonly strategy: AiStrategy;
  readonly frugal: boolean;
  readonly needRoles: readonly Role[];
  readonly metaRole: Role;
  readonly ageing: number;
}

/** The role the season's meta favours (seeded per world and season). */
export function metaRole(w: Pick<World, "seed" | "season">): Role {
  return ROLES[Math.floor(streamFor(w.seed, `meta-role:${w.season}`)() * ROLES.length)]!;
}

export function aiIntent(w: World, teamId: string, rep: Record<string, number> = reputations(w)): AiIntent {
  const t = w.teams[teamId]!;
  const r = rep[teamId] ?? 0.5;
  const strategy: AiStrategy = r >= I.contendRep ? "contend" : r <= I.developRep ? "develop" : "balanced";
  const starters = t.roster.slice(0, SEASON_MODEL.starters).map((id) => w.players[id]).filter((p): p is WorldPlayer => !!p);
  const have = new Set(starters.map((p) => p.role));
  return {
    strategy,
    frugal: (w.club?.finances[teamId]?.balance ?? 0) < 0,
    needRoles: ROLES.filter((role) => !have.has(role)),
    metaRole: metaRole(w),
    ageing: starters.filter((p) => p.age >= I.agingAge).length,
  };
}

export function aiScore(intent: AiIntent, p: WorldPlayer, e: AbilityEstimate): number {
  const youth = intent.strategy === "develop" ? I.youthDevelop : intent.strategy === "balanced" ? I.youthBalanced : 0;
  let s = e.ca;
  if (p.role && intent.needRoles.includes(p.role)) s += I.needBonus;
  if (p.role === intent.metaRole) s += I.metaBonus;
  if (p.age <= I.youthAge) s += youth * Math.max(0, e.pa - e.ca);
  if (p.age >= I.agingAge && intent.ageing > 0) s -= I.agePenalty;
  return s;
}

/** Would this club buy the player at all (an upgrade by its own plan)? */
export function aiWants(intent: AiIntent, p: WorldPlayer, e: AbilityEstimate, weakest: number, margin: number, listed: boolean): boolean {
  const needed = !!p.role && intent.needRoles.includes(p.role);
  if (e.ca >= weakest + margin - (needed ? I.needRelief : 0) - (listed ? I.listedRelief : 0)) return true;
  return intent.strategy === "develop" && p.age <= I.youthAge && e.pa >= weakest + I.prospectGap && e.ca >= weakest - I.prospectFloor;
}
