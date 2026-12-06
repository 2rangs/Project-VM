// PROJECT V — @pv/player-humanity public API.
//
// Per-player, per-assigned-agent human tendencies and the deterministic effects they drive. Pure
// and dependency-free. The round-simulator (cast quality) and match-runner (profile / form
// adjustments) call these behind the MatchConfig.playerHumanity flag; with the flag off nothing
// here is invoked and the sim is byte-identical to main.

export type { PlayerHumanity } from "./types.js";
export { NEUTRAL_HUMANITY } from "./types.js";

export type { HumanityInput, HumanityAttrs } from "./derive.js";
export {
  deriveHumanity,
  deriveAgentMastery,
  deriveShotReliance,
  deriveComposure,
  experienceFactor,
  normName,
} from "./derive.js";

export {
  // agent mastery → cast quality (round-simulator)
  castPositionErrorUnits,
  lineupErrorUnits,
  forgetsCast,
  flashCatchesTeammate,
  castWindupPenaltyMs,
  // shot reliance → decision profile (match-runner)
  shotProfileShift,
  // composure → pressure-round nerve (match-runner)
  pressureClutchPenalty,
  // bounds (exported for tests / docs)
  MAX_CAST_ERROR_UNITS,
  MAX_LINEUP_ERROR_UNITS,
  MAX_FORGET_PROB,
  MAX_FRIENDLY_FLASH_PROB,
  MAX_WINDUP_PENALTY_MS,
  SHOT_AGGRESSION_SHIFT,
  SHOT_DISCIPLINE_SHIFT,
  MAX_PRESSURE_CLUTCH_PENALTY,
} from "./perturb.js";
