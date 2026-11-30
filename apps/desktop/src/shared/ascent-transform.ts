// Ascent world→minimap transform. COPIED from PV-4
// origin/claude/pv-spatial:datasets/spatial/ascent/coordinate-system.json
// (2026-11-18). Source of truth is PV-4; used here only to attach a transform to
// simulated replays so the viewer can project them. Swap for a Spatial adapter
// at integration (see README "Swap points").
// Single source of truth is now shared/maps.ts (the per-map registry); this re-export is kept so
// existing call sites that only need Ascent keep working.
export { ASCENT_TRANSFORM } from './maps.ts';
