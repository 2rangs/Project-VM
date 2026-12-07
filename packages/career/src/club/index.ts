// Club operations: contracts, finance, transfers and free agency, training. docs/CLUB_OPERATIONS.md.
export * from "./types.ts";
export { CLUB_MODEL } from "./constants.ts";
export { windowStatus, windowOpen, seasonStartDate, seasonEndDate, type WindowStatus } from "./calendar.ts";
export {
  abilityIndex, abilityScale, potentialWeight, marketWage, marketWageFromIndex, staffWage, valueFrom, playerValue, contractFactor,
  ageValueFactor, reputations, clubSalary, ambitionOf, expectedRole, startingYears, roundTo,
} from "./market.ts";
export {
  book, wageBill, annualCosts, operationsCost, prizeFor, resultScore, regionOrder, placements, sponsorshipFor,
  setSeasonBudgets, monthlyFinance, seasonEndFinance,
} from "./finance.ts";
export { money, MSG } from "./messages.ts";
export {
  askingPrice, clubAnswer, playerUtility, playerAnswer, preferredYears, offerBlocker, makeOffer, submitOfferMut, answerCounter,
  answerIncoming, releasePlayer, suggestedTerms, aiMarketRound, joinRoster,
  type OfferRequest, type OfferError, type ClubAnswer, type PlayerAnswer,
} from "./transfers.ts";
export {
  FOCUS_GROUPS, TEAM_FOCI, INDIV_FOCI, GROUP_OF, weeklyVector, nextFatigue, trainingWeek, exposureShares, focusFactors, seasonFocus,
  setTrainingPlan, setIndividualFocus, practiceAdjustedRecords, withPractice, defaultPlan, type MapRecordLike,
} from "./training.ts";
export {
  initClub, reconcileContracts, clubOnDay, clubOnMonth, clubSeasonEnd, clubBeforeSeasonEnd, clubAfterSeasonAdvance,
  clubOnDayMut, clubOnMonthMut, clubBeforeSeasonEndMut, clubAfterSeasonAdvanceMut,
  type InitClubOptions, type SeasonEndContext,
} from "./ops.ts";
export { clubCareerHook, drainClubOutbox, syncClubInbox, careerStandings } from "./career-hook.ts";
export { DEPTH_MODEL, CLUB_FLAGS, setClubFlags } from "./constants.ts";
export {
  agentOf, agentFee, requiredMargin, bonusOdds, effectiveWage, clauseTerm, freeAgentTimeFactor, moraleOf, moraleTarget, moraleWeek,
  adjustMoraleMut, playShare, playTimeGap, recentShare, clubSeriesResultMut, type Agent, type SeriesResult,
} from "./people.ts";
export { boardOf, emptyBoard, facilitiesOf, setObjectives, boardOnSeries, boardOnMonth, boardSeasonReview, boardRequest, boardRequestMut, type RequestAnswer } from "./board.ts";
export { physioFactor, staffDemand, staffMarket, hireStaff, hireStaffMut, fireStaff, type StaffRow, type StaffError } from "./staff-market.ts";
export * from "./depth-types.ts";
export * from "./personality.ts";
export * from "./negotiation.ts";
export * from "./ai-intent.ts";
export { completeOfferMut } from "./transfers.ts";
export { isDeadlineDay, DEADLINE_DAYS } from "./calendar.ts";
