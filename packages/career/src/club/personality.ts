// Contract personality: what a player (and his agent) wants at the table. FM's hidden
// "ambition / loyalty / greed (controversy)" — seeded per player so the career is deterministic.
//
//   ambition       club/market.ts ambitionOf (already drives the move utility) — unchanged
//   loyalty  l     generated: u;   real: estimated = 0.4·u + 0.35·age term + 0.25·(1 − hardness)
//   greed    g     generated: u;   real: estimated = 0.4·u + 0.35·agent hardness + 0.25·stature
//     age term  = clamp((age − 18) / 12, 0, 1)          (older pros value staying put)
//     stature   = v(CA) on the calibration scale        (stars ask for more)
// Real players have no personality data in the VCT set: their values are ESTIMATES from age, the
// agent and their level, flagged `estimated` with the basis, so the UI can show them as such.
//
// How they act (club/negotiation.ts):
//   loyalty  renewal utility + wLoyalStay · l;  leaving the current club − wLoyalLeave · l
//            patience in renewal talks + loyalty
//   greed    the agent's required margin + greedMargin · (g − 0.5); his opening anchor premium
//            anchorGreed · g; asks for a signing-on fee when g ≥ bonusGreed; patience − greed
import type { World, WorldPlayer } from "../model.ts";
import { clamp, streamFor } from "../rng.ts";
import { ambitionOf, abilityScale } from "./market.ts";
import { agentOf } from "./people.ts";

export interface ContractPersonality {
  readonly ambition: number;
  readonly loyalty: number;
  readonly greed: number;
  /** True for real players: the values are estimates (no personality data), see `basis`. */
  readonly estimated: boolean;
  readonly basis: string;
}

export function contractPersonality(w: World, p: Pick<WorldPlayer, "playerId" | "age" | "origin" | "ca">): ContractPersonality {
  const rng = streamFor(w.seed, `contract-personality:${p.playerId}`);
  const uL = rng();
  const uG = rng();
  const ambition = ambitionOf(w, p.playerId);
  if (p.origin !== "real") return { ambition, loyalty: r3(uL), greed: r3(uG), estimated: false, basis: "generated" };
  const h = agentOf(w, p.playerId).hardness;
  const ageTerm = clamp((p.age - 18) / 12, 0, 1);
  const stature = p.ca == null ? 0.5 : abilityScale(w, p.ca);
  return {
    ambition,
    loyalty: r3(clamp(0.4 * uL + 0.35 * ageTerm + 0.25 * (1 - h), 0, 1)),
    greed: r3(clamp(0.4 * uG + 0.35 * h + 0.25 * stature, 0, 1)),
    estimated: true,
    basis: "age, agent, level",
  };
}

/** A trait as a 1–20 band label for the UI (low / medium / high). */
export function traitBand(v: number): "low" | "mid" | "high" {
  return v < 0.35 ? "low" : v > 0.65 ? "high" : "mid";
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
