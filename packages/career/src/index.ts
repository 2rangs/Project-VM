// @pv/career — generated players and staff ("regens") and the season loop that brings them into
// the world. Pure TS (no Node APIs) so the desktop renderer can run it; `@pv/career/game-data`
// builds the starting world from @pv/game-data under Node. See docs/GENERATED_PEOPLE.md.
export * from "./model.ts";
export * from "./regions.ts";
export { DIFFICULTIES, DIFFICULTY_IDS, resolveDifficulty, type DifficultyId, type DifficultyKnobs } from "./difficulty.ts";
export { CAREER_MODEL, maturity, closingRate, declineLoss, playTimeFactor, coachFactor, uncertaintyAfter, impliedPeak } from "./ability.ts";
export { deriveCalibration, compositeOf, attrValue, type Calibration, type RealPlayerInput } from "./calibration.ts";
export { generatePlayer, generateStaff, peakProfile, staffQuality, STAFF_MODEL, type PlayerGenRequest, type StaffGenRequest } from "./generate.ts";
export { generateHandle, generatePersonName, normalizeHandle, isBlockedHandle, type PersonName } from "./names.ts";
export { estimateAbility, estimateAttributes, teamScout, toScale200, SCOUT_MODEL, UNRATED_ABILITY, type AbilityEstimate, type AttributeEstimate } from "./scouting.ts";
export { advanceSeason, type AdvanceOptions, openSeason, developPlayer, retirementHazard, staffRetirementHazard, seasonMaps, caOf, regionPopulation, SEASON_MODEL, type AdvanceSeasonOptions } from "./season.ts";
export {
  createWorld, estimateRealAge, listPlayers, freeAgents, generatedPlayers, newProspects, newStaff,
  startingFive, teamStaffInputs, scoutView, teamOf, populationSummary,
  type CreateWorldOptions, type RealTeamInput,
} from "./world.ts";
export { serializeWorld, deserializeWorld, SAVE_FORMAT } from "./save.ts";
export { mulberry32, deriveSeed } from "./rng.ts";
export * from "./club/index.ts";
// --- Career mode: calendar, competition, inbox, extension hooks (docs/CAREER_MODE.md) ---
export * from "./career/calendar.ts";
export * from "./career/inbox.ts";
export * from "./career/hooks.ts";
export type * from "./career/types.ts";
export * from "./career/schedule.ts";
export * from "./career/circuit.ts";
export { circuitProgress, upsetNews, UPSET_GAP } from "./career/progress.ts";
export * from "./career/career.ts";
export * from "./career/quick-sim.ts";
export * from "./career/quick-fit.ts";
export * from "./career/save.ts";
export * from "./career/readiness.ts";
export * from "./career/loop.ts";
// One inbox (career/inbox.ts), one date helper (career/calendar.ts) and one teamStrength
// (club/market.ts, re-exported by career/schedule.ts) for the whole package.
// --- Scouting knowledge (attribute fog), development drivers, the manager's academy (docs/GENERATED_PEOPLE.md §9–12) ---
export * from "./knowledge.ts";
export * from "./development.ts";
export * from "./academy.ts";
export { scoutingCareerHook } from "./knowledge-hook.ts";
// --- Media, press conferences, player interactions and team chemistry (backlog #7) ---
export * from "./media.ts";
export { mediaCareerHook } from "./media-hook.ts";
// --- Career depth: negotiations, personality, squad dynamics, youth, AI intent (docs/handoff/career-depth.md) ---
export * from "./dynamics.ts";
export * from "./youth.ts";
export { depthCareerHook } from "./depth-hook.ts";
export * from "./world-report.ts";
