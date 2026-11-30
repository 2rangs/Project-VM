// Desktop map registry — the one place the app learns what a map is: its display name, its
// world→minimap transform, its spike sites (A/B, plus C on Haven and Lotus), and whether the
// engine should run it on its own geometry.
//
// Self-contained on purpose. The engine's canonical registry lives in @pv/spatial-engine
// (packages/spatial-engine/src/maps.ts), but that module reads datasets off disk (node:fs), so it
// must never be pulled into the renderer bundle. The transforms below are copied verbatim from each
// map's datasets/spatial/<id>/coordinate-system.json `transform` (valorant-api xMultiplier/
// yMultiplier/xScalarToAdd/yScalarToAdd, read 2026-11-18); keep them in sync with that source.
import type { CoordinateTransform } from '@pv/replay-engine';

export type MapId =
  | 'ascent' | 'abyss' | 'bind' | 'breeze' | 'fracture' | 'haven'
  | 'icebox' | 'lotus' | 'pearl' | 'split' | 'sunset';
export type SiteLetter = 'A' | 'B' | 'C';

/** Every map with a committed spatial dataset, in registry order (Ascent first). */
export const MAP_IDS: readonly MapId[] = [
  'ascent', 'abyss', 'bind', 'breeze', 'fracture', 'haven',
  'icebox', 'lotus', 'pearl', 'split', 'sunset',
];

export interface MapInfo {
  readonly id: MapId;
  readonly displayName: string;
  readonly uuid: string;
  /** Spike sites, in order. Haven and Lotus have three. */
  readonly sites: readonly SiteLetter[];
  readonly transform: CoordinateTransform;
}

const TWO: readonly SiteLetter[] = ['A', 'B'];
const THREE: readonly SiteLetter[] = ['A', 'B', 'C'];

export const MAPS: Readonly<Record<MapId, MapInfo>> = {
  ascent: { id: 'ascent', displayName: 'Ascent', uuid: '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319', sites: TWO, transform: { xMultiplier: 7e-05, yMultiplier: -7e-05, xScalarToAdd: 0.813895, yScalarToAdd: 0.573242 } },
  abyss: { id: 'abyss', displayName: 'Abyss', uuid: '224b0a95-48b9-f703-1bd8-67aca101a61f', sites: TWO, transform: { xMultiplier: 8.1e-05, yMultiplier: -8.1e-05, xScalarToAdd: 0.5, yScalarToAdd: 0.5 } },
  bind: { id: 'bind', displayName: 'Bind', uuid: '2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba', sites: TWO, transform: { xMultiplier: 5.9e-05, yMultiplier: -5.9e-05, xScalarToAdd: 0.576941, yScalarToAdd: 0.967566 } },
  breeze: { id: 'breeze', displayName: 'Breeze', uuid: '2fb9a4fd-47b8-4e7d-a969-74b4046ebd53', sites: TWO, transform: { xMultiplier: 7e-05, yMultiplier: -7e-05, xScalarToAdd: 0.465123, yScalarToAdd: 0.833078 } },
  fracture: { id: 'fracture', displayName: 'Fracture', uuid: 'b529448b-4d60-346e-e89e-00a4c527a405', sites: TWO, transform: { xMultiplier: 7.8e-05, yMultiplier: -7.8e-05, xScalarToAdd: 0.556952, yScalarToAdd: 1.155886 } },
  haven: { id: 'haven', displayName: 'Haven', uuid: '2bee0dc9-4ffe-519b-1cbd-7fbe763a6047', sites: THREE, transform: { xMultiplier: 7.5e-05, yMultiplier: -7.5e-05, xScalarToAdd: 1.09345, yScalarToAdd: 0.642728 } },
  icebox: { id: 'icebox', displayName: 'Icebox', uuid: 'e2ad5c54-4114-a870-9641-8ea21279579a', sites: TWO, transform: { xMultiplier: 7.2e-05, yMultiplier: -7.2e-05, xScalarToAdd: 0.460214, yScalarToAdd: 0.304687 } },
  lotus: { id: 'lotus', displayName: 'Lotus', uuid: '2fe4ed3a-450a-948b-6d6b-e89a78e680a9', sites: THREE, transform: { xMultiplier: 7.2e-05, yMultiplier: -7.2e-05, xScalarToAdd: 0.454789, yScalarToAdd: 0.917752 } },
  pearl: { id: 'pearl', displayName: 'Pearl', uuid: 'fd267378-4d1d-484f-ff52-77821ed10dc2', sites: TWO, transform: { xMultiplier: 7.8e-05, yMultiplier: -7.8e-05, xScalarToAdd: 0.480469, yScalarToAdd: 0.916016 } },
  split: { id: 'split', displayName: 'Split', uuid: 'd960549e-485c-e861-8d71-aa9d1aed12a2', sites: TWO, transform: { xMultiplier: 7.8e-05, yMultiplier: -7.8e-05, xScalarToAdd: 0.842188, yScalarToAdd: 0.697578 } },
  sunset: { id: 'sunset', displayName: 'Sunset', uuid: '92584fbe-486a-b1b2-9faa-39b0f486b498', sites: TWO, transform: { xMultiplier: 7.8e-05, yMultiplier: -7.8e-05, xScalarToAdd: 0.5, yScalarToAdd: 0.515625 } },
};

/** The Ascent transform, kept as a named export for the many call sites that default to it. */
export const ASCENT_TRANSFORM: CoordinateTransform = MAPS.ascent.transform;

/** Normalize any map name/id ("Ascent", "ascent", " bind ") to a known MapId, or null. */
export function toMapId(map: string | null | undefined): MapId | null {
  if (!map) return null;
  const id = map.trim().toLowerCase();
  return (MAP_IDS as readonly string[]).includes(id) ? (id as MapId) : null;
}

export function isMapId(map: string): map is MapId {
  return toMapId(map) !== null;
}

/** Map info for an id/name; falls back to Ascent for an unknown map (e.g. a veto-pool map with no dataset). */
export function mapInfo(map: string | null | undefined): MapInfo {
  return MAPS[toMapId(map) ?? 'ascent'];
}

export function mapTransform(map: string | null | undefined): CoordinateTransform {
  return mapInfo(map).transform;
}

export function mapDisplayName(map: string | null | undefined): string {
  return mapInfo(map).displayName;
}

export function mapSites(map: string | null | undefined): readonly SiteLetter[] {
  return mapInfo(map).sites;
}

export function isThreeSite(map: string | null | undefined): boolean {
  return mapSites(map).length >= 3;
}

/**
 * The `geometry` a match should be simulated on (MatchConfig.geometry). Ascent — and any map
 * without its own committed dataset — stays on the default Ascent geometry (`undefined`), which
 * keeps Ascent byte-identical; every other pool map runs on its own geometry ("own"). The engine's
 * `geometryOf` collapses "own" back to "ascent" for the Ascent map, so passing "own" for Ascent
 * would also be identical — undefined is used to keep the default path untouched.
 */
export function geometryForMap(map: string | null | undefined): 'own' | undefined {
  const id = toMapId(map);
  return id && id !== 'ascent' ? 'own' : undefined;
}
