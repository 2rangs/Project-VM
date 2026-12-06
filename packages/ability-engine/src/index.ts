// PROJECT V — ability-engine public API.
//
// Deploys abilities as live effect objects and bridges them into spatial (LoS/path),
// perception (smoke/reveal) and combat (flash). Reveals are frozen snapshots (no
// omniscient leak). Includes availability checks for PV-3's Constraint Validation.

export * from "./types.js";
export { AbilityEngine, WALL_SEGMENT_RADIUS_UNITS } from "./engine.js";
export type { SnapshotEnemy, UseOptions } from "./engine.js";
export { buildAbilityCatalog, requireAbility } from "./catalog.js";
export type { AbilityCatalog } from "./catalog.js";
export { abilitySpecFromCatalog, primaryEffect, metersToUnits, UNITS_PER_METER } from "./catalog-adapter.js";
export { checkAvailability } from "./availability.js";
export {
  visionBlockerIsSmoke,
  toPerceptionAbilityStates,
  deniedZoneIds,
  activeAreaDenials,
  activeGroundPatches,
  deployedEffects,
  visionBlockedZones,
  visionOccluders,
  DEFAULT_OCCLUDER_RADIUS_UNITS,
  revealedEnemies,
  combatFlashBlindMs,
} from "./adapters.js";
export type { GroundPatch, DeployedEffect } from "./adapters.js";
export * from "./mechanics.js";
export * from "./lineups.js";
