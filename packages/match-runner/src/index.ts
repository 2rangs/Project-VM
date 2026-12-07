// PROJECT V — @pv/match-runner public API.
//
// Match-level VALORANT simulation: extends PV-4's round loop into a full map
// (pistol → halves → first to 13 w/ 2-round lead → overtime) with cross-round economy and
// ultimate-point carryover, driven by PV-3's TeamDecisionPolicy over both sides
// (DECISION-004: policy input is observation-only; no WorldState). Deterministic per seed
// (DECISION-010).
export { runMatch, attackerFor, MatchEngine, observedTendencies } from "./match.js";
export type {
  MatchConfig,
  MatchTuning,
  MatchResult,
  RoundRecord,
  RunMatchOptions,
  TeamRef,
  TeamSlot,
  Side,
  OpponentMemory,
} from "./match.js";
// Interactive match session + tactical timeouts (PV-6 desktop drives this round-by-round).
export { createMatchSession } from "./session.js";
export type {
  MatchSession,
  MatchSessionState,
  MatchSessionOptions,
  MatchSessionResult,
  TimeoutLogEntry,
} from "./session.js";
export type {
  TeamOrder,
  StrategyOrder,
  AttackStrategyOrder,
  DefenseStrategyOrder,
} from "./orders.js";
export { resolveTeamRef, teamSkills, rosterSkills, rosterHumanity, rosterAgentMastery, isKnownTeam, simulatableTeamRefs, type RosterPlayer } from "./teams.js";
// Per-map agent comp choice (MatchConfig.compSelection / comps; docs/STAT_OUTCOME_MATRIX.md "CC").
export { chooseComp, scoreComps, teamCompOptions, assignSeats, validateComp, fieldableAgent, spikeCarrierSeat, COMP_CHOICE_DEFAULTS } from "./comp-select.js";
export type { CompChoice, CompCandidate, CompChoiceTuning, CompChoiceRequest } from "./comp-select.js";
export { ASCENT_COMP } from "./abilities.js";
export {
  newTeamEconomy,
  decideBuy,
  decideTeamBuy,
  afterBuy,
  settleRound,
  saveWorth,
  postRoundPickups,
  floorAfterRound,
  halfReset,
  overtimeReset,
  spend,
  priceOf,
  ultCost,
  DEFAULT_ECONOMY_OPTIONS,
} from "./economy.js";
export type { TeamEconomy, PlayerEconomy, BuyDecision, BuyTier, BuyPlan, PlayerBuy, EconomyCall, EconomyOptions, BuyContext, PlayerContext, TeamDecisionTraits, PlayerSettlement, Pickup } from "./economy.js";
export { renderMatchSummary, renderDecisionTrace } from "./report.js";
// --- Post-match player box score (K/D, KAST, ADR, first kills, multikills, clutches, trades) ---
export { computeBoxScore, deriveRates, mergePlayerStats, TRADE_WINDOW_MS } from "./box-score.js";
export type { MatchBoxScore, PlayerMatchStats, PlayerRates, ClutchTally, RoundInput, RoundPlayer } from "./box-score.js";
// --- Series layer: veto, map mastery, scouting, best-of-N (docs/SERIES_AND_VETO.md) ---
export { runSeries, createSeriesSession, prepareSeries, seriesGameLogs, renderSeriesSummary, sideInRound, SIMULATED_GEOMETRY, VETO_BELIEF } from "./series.js";
export type {
  SeriesConfig,
  SeriesTeamConfig,
  SeriesPreparation,
  SeriesGameResult,
  SeriesResult,
  SeriesState,
  SeriesSession,
  SeriesSessionOptions,
  SeriesGameSession,
} from "./series.js";
export {
  VetoProcess,
  recommendVeto,
  recommendSide,
  seriesWinProbability,
  validateVetoFormat,
  vctGrandFinalBo5,
  VCT_BO1,
  VCT_BO3,
  VCT_BO5,
  VETO_FORMATS,
  MAP_POOLS,
  DEFAULT_MAP_POOL,
} from "./veto.js";
export type { VetoStep, VetoFormat, VetoMap, VetoAction, VetoPrompt, VetoBeliefs, VetoRecommendation, SeriesTeam, SeriesFormatId, StartSide } from "./veto.js";
export { mapMastery, masteryEngineInputs, leagueMasteryReference, experienceHalfGames, defaultLineup, MASTERY_MODEL, MASTERY_EFFECTS } from "./mastery.js";
export type { MapMastery, MasteryComponent, MasteryRequest, MasteryApplication } from "./mastery.js";
export { buildScoutingReport, opponentPriorFromLogs, siteEvidence, teamGameLog, estimateOpponentMastery, rosterUptake, gamesReviewed, SCOUTING_MODEL } from "./scouting.js";
export type { ScoutingReport, ScoutingRequest, ScoutingQuality, ScoutedMap, ScoutedPlayer, SiteEvidence, TeamGameLog, TeamRoundLog, PlayerGameLine, WeightedLog } from "./scouting.js";
export { gamePlanPrior, applyTraitDelta } from "./team-inputs.js";
export type { TeamMatchInputs, GamePlan, SeriesGameContext } from "./team-inputs.js";
// Plant spots and post-plant / retake plans (tactics screen API; shared-types plant-plans.ts, ENGINE_TRUTH §12)
export { plantSpotsOf, choosePlantSpot, plantSpotAt } from "@pv/round-simulator";
export type { PlantRecord, PlantCandidate, SitePlantSpots } from "@pv/round-simulator";
export { planForSpot } from "@pv/shared-types";
export type { PlantSpotKind, PlantChoice, PlantPreferences, PostPlantPlan, RetakePlan, PostPlantPlans, RetakePlans, SpotPlans, PlantSpotRef, PostPlantDecision, RetakeDecision } from "@pv/shared-types";
export { plantSpotRefOf, pointSightOf } from "./setup.js";
// --- In-match management + match prep (docs/MATCH_MANAGEMENT.md) ---
export { createManagedSession } from "./managed-session.js";
export type { ManagedSession, ManagedSessionOptions, ManagedSessionState, ManagedSessionResult, ManagerState, ManagerDecision, DecisionOutcome, DecisionKind } from "./managed-session.js";
export {
  MORALE_MODEL, TIMEOUT_MODEL, RISK_MODEL, AVERAGE_MANAGER, NEUTRAL_SHOUTS, TEAM_TALKS, BROKEN_ECONOMY_PER_PLAYER,
  moodAfterRound, moodAfterTimeout, talkEffect, talkSituation, mindRoundInputs, shoutStrategy, aiManagerDecision, aiTeamTalk,
  alertsAfterRound, teamPersonalities, summarizeMind, withMood,
} from "./manager.js";
export type { ManagerProfile, Shouts, TempoShout, RiskShout, DefenseShout, TeamTalk, TalkSituation, Personality, PlayerMind, TeamMind, Alert, AlertKind } from "./manager.js";
export { buildOpponentReport, scoutingFilm, planTeamInputs, planShouts, planPending, bookPick, BOOK_MIN_CREDITS } from "./prep.js";
export type { MatchPlan, OpponentReport, PendingPlanOptions, Rate } from "./prep.js";
export type { RoundTeamInputs } from "./team-inputs.js";
