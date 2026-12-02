// PROJECT V — player-humanity types.
//
// A player's "humanity" is three per-player, per-assigned-agent tendencies in [0,1]. They do NOT
// change a player's ceiling; they bias how often, and how well, a player does the human parts of
// the game — using an agent's kit, leaning on the gun, and holding up under pressure.

/** The three tendencies, each in [0,1]. Higher = more skilled / more composed; 0.5 shotReliance = neutral. */
export interface PlayerHumanity {
  /**
   * Agent mastery on the agent the player is CURRENTLY assigned (not the player in general). Low
   * mastery degrades ability execution: misplaced/late/forgotten casts, teammate flashes, missed
   * lineups. This is the flagship axis — it is the one the manager controls by assigning agents.
   */
  readonly agentMastery: number;
  /**
   * Shot reliance: how much the player reaches for the gun instead of utility in shot-reliance
   * situations (clutch, health/eco pressure, post-kill confidence). 0.5 = neutral; >0.5 leans on
   * aim (dry peeks, saved utility); <0.5 leans on utility.
   */
  readonly shotReliance: number;
  /** Composure: resistance to pressure mistakes. Low composure + high pressure = decision noise. */
  readonly composure: number;
}

/** A neutral, competent default used when a team/player has no data (README: neutral when unknown). */
export const NEUTRAL_HUMANITY: PlayerHumanity = {
  agentMastery: 0.8,
  shotReliance: 0.5,
  composure: 0.6,
};
