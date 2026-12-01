// Per-map geometry for the live view (2D tactical map, nav-debug overlay, 3D blockout): the zone
// graph + navigation roadmap. Ascent is bundled statically (so it and the browser stub keep working
// synchronously and byte-identically); every other map is fetched on demand from the main process
// (IPC mapData → datasets/spatial/<id>) and cached, so only the maps actually played are ever loaded
// (low-spec principle). An unknown map or a read failure falls back to the bundled Ascent geometry.
import navgraphAscent from '../../../data/sim/ascent.navgraph.json';
import roadmapAscent from '../../../data/sim/ascent.nav.json';
import { buildNav, type NavData, type NavModel } from '../../matchday/nav.ts';
import { buildRoadmap, type RoadmapData, type Roadmap } from '../../matchday/navdebug.ts';
import type { PlantZone } from './cams3d-loader.ts';
import { bridge } from '../../platform.ts';
import { toMapId } from '../../../shared/maps.ts';
import type { MapTraversal } from '../../../shared/ipc.ts';

export interface MapGeometry {
  mapId: string;
  nav: NavModel;
  plantZones: PlantZone[];
  roadmap: Roadmap;
  /** Gameplay traversal links shown on the 2D map (teleporter / zipline / rope / jump). */
  traversals: MapTraversal[];
}

function build(mapId: string, navgraph: unknown, roadmapData: unknown, traversals: MapTraversal[] = []): MapGeometry {
  const ng = navgraph as NavData & { plantZones?: PlantZone[] };
  return {
    mapId,
    nav: buildNav(ng),
    plantZones: ng.plantZones ?? [],
    roadmap: buildRoadmap(roadmapData as RoadmapData),
    traversals,
  };
}

/** The bundled Ascent geometry — the default and the fallback for every map. */
export const ASCENT_GEOMETRY: MapGeometry = build('ascent', navgraphAscent, roadmapAscent);

const cache = new Map<string, MapGeometry>([['ascent', ASCENT_GEOMETRY]]);
const inFlight = new Map<string, Promise<MapGeometry>>();

/** Load (or return the cached) geometry for a map; resolves to the Ascent geometry if unavailable. */
export function loadMapGeometry(mapId: string | null | undefined): Promise<MapGeometry> {
  const id = toMapId(mapId) ?? 'ascent';
  const cached = cache.get(id);
  if (cached) return Promise.resolve(cached);
  let p = inFlight.get(id);
  if (!p) {
    p = (async () => {
      let geo = ASCENT_GEOMETRY;
      try {
        const data = await bridge.loadMapData(id);
        if (data) geo = build(id, data.navgraph, data.roadmap, data.traversals ?? []);
        else console.warn(`[map-geometry] no committed geometry for "${id}" — using Ascent blockout`);
      } catch (e) {
        console.warn(`[map-geometry] failed to load "${id}" — using Ascent blockout`, e);
      }
      cache.set(id, geo);
      inFlight.delete(id);
      return geo;
    })();
    inFlight.set(id, p);
  }
  return p;
}

/** The geometry already loaded for a map, or the Ascent geometry if it has not been loaded yet. */
export function preparedMapGeometry(mapId: string | null | undefined): MapGeometry {
  return cache.get(toMapId(mapId) ?? 'ascent') ?? ASCENT_GEOMETRY;
}
