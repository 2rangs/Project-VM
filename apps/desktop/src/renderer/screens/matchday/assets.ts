// Match assets, prepared while the game loads — not when a view first needs them.
//
// preloadMatchAssets() is started together with the match simulation / session start and the
// loading screen waits for it, so by the time the live view opens:
//   · the optional real map mesh for the team cams is read, parsed and has its ray-cast index
//     built (CamStage3D only attaches it and uploads it once),
//   · the minimap image is resolved and decoded (the tactical map shows it at once).
// Switching to the team cams therefore never starts a load of its own. When no mesh is installed
// (assets/maps/<map>.glb is optional and never in git) the state is 'absent' and the cams use the
// navgraph blockout; a mesh that cannot be parsed is 'failed' and the blockout is used with a note.
import { useSyncExternalStore } from 'react';
import { Assets } from 'pixi.js';
import { minimapUrl } from '../../game-assets/catalog.ts';
import { bridge } from '../../platform.ts';
import { mapDisplayName, toMapId } from '../../../shared/maps.ts';
import { loadMapGeometry } from './map-geometry.ts';

export type MeshState = 'idle' | 'loading' | 'ready' | 'absent' | 'failed';

// `root` is a three.js Object3D, kept as `object` here so this module (on the 2D / loading path)
// never pulls in three.js; the 3D stage casts it back. See mesh3d.ts for the lazy parse.
// `mapId` is the map the cached mesh / minimap belong to, so switching maps between matches reloads
// them instead of showing the previous map's assets.
interface Store { mapId: string; mesh: MeshState; root: object | null; triangles: number; minimapUrl: string | null; minimapOk: boolean | null }
const store: Store = { mapId: 'ascent', mesh: 'idle', root: null, triangles: 0, minimapUrl: null, minimapOk: null };
const listeners = new Set<() => void>();
let snapshot = { mesh: store.mesh, minimapOk: store.minimapOk };
const emit = () => { snapshot = { mesh: store.mesh, minimapOk: store.minimapOk }; for (const l of listeners) l(); };
let pending: Promise<void> | null = null;

async function loadMesh(mapId: string): Promise<void> {
  if (store.mesh === 'ready' || store.mesh === 'absent') return;
  store.mesh = 'loading'; emit();
  try {
    // the local in-game map (textured + baked light, ingame-map3d.ts) when the user has one for this map
    const ingame = await bridge.loadMapInGame(mapId).catch(() => null);
    if (ingame) {
      try {
        const { prepareInGameMapStandalone } = await import('./ingame-map3d.ts');
        const t0 = performance.now();
        const { root, triangles, draws } = await prepareInGameMapStandalone(ingame);
        store.root = root; store.triangles = triangles; store.mesh = 'ready';
        console.info(`[assets] in-game map ready: ${Math.round(triangles).toLocaleString()} triangles, ${draws} draws, ${Math.round(performance.now() - t0)} ms`);
        emit();
        return;
      } catch (e) {
        console.warn('[assets] in-game map failed to load — trying the plain map mesh', e);
      }
    }
    const bytes = await bridge.loadMapMesh(mapId);
    if (!bytes) { store.mesh = 'absent'; emit(); return; }
    const { prepareMeshBytes } = await import('./mesh3d.ts'); // lazy: three.js loads only when a mesh exists
    const { root, triangles } = await prepareMeshBytes(bytes);
    store.root = root; store.triangles = triangles; store.mesh = 'ready';
    console.info(`[assets] map mesh ready: ${Math.round(triangles).toLocaleString()} triangles`);
  } catch (e) {
    console.warn('[assets] map mesh failed to load — the team cams use the blockout', e);
    store.mesh = 'failed';
  }
  emit();
}

async function loadMinimap(mapId: string): Promise<void> {
  if (store.minimapOk) return;
  try {
    const url = await minimapUrl(mapDisplayName(mapId)); // the game's own minimap, from the cached catalogue
    if (!url) { store.minimapOk = false; emit(); return; }
    await Assets.load({ src: url, loadParser: 'loadTextures' }); // cached: MatchStage.setMap(url) resolves instantly
    store.minimapUrl = url; store.minimapOk = true;
  } catch { store.minimapOk = false; }
  emit();
}

/** Forget the previous map's mesh / minimap so the next match reloads its own. */
function resetForMap(mapId: string): void {
  store.mapId = mapId;
  store.mesh = 'idle'; store.root = null; store.triangles = 0;
  store.minimapUrl = null; store.minimapOk = null;
  emit();
}

/**
 * Start (or join) the preparation of everything the live view needs for `mapId`. Never rejects;
 * resolves once every part has settled or after `maxWaitMs`, so a loading screen that awaits it
 * cannot hang. Loads the map's committed geometry (for the 2D map / 3D blockout), its minimap image
 * and, on higher graphics, its real mesh — only for the map being played.
 */
export function preloadMatchAssets(mapId = 'ascent', maxWaitMs = 20000, want3d = true, quality?: 'low' | 'medium' | 'high'): Promise<void> {
  const id = toMapId(mapId) ?? 'ascent';
  // A different map than the one in flight / cached: drop the old assets and start fresh.
  if (!pending && store.mapId !== id) resetForMap(id);
  // On low graphics the team cams are off, so the map mesh (three.js + GLB parse + BVH build) is
  // never read — only the minimap and geometry the tactical 2D map needs are prepared.
  if (!pending) pending = Promise.all([
    want3d ? loadMesh(id) : Promise.resolve(),
    // the user's local model pack (if any): parsed now so the cams open with the real models in place
    want3d ? import('./pack-preload.ts').then((m) => m.preloadPackForMatch(quality ?? 'medium')).catch(() => undefined) : Promise.resolve(),
    loadMinimap(id),
    loadMapGeometry(id).then(() => undefined),
  ]).then(() => undefined, () => undefined).finally(() => { pending = null; });
  return Promise.race([pending, new Promise<void>((res) => setTimeout(res, maxWaitMs))]);
}

export const preparedMesh = (): object | null => store.root;
export const preparedMinimapUrl = (): string | null => store.minimapUrl;

/** Asset state for React (mesh + minimap), updated as the preload settles. */
export function useMatchAssets(): { mesh: MeshState; minimapOk: boolean | null } {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => snapshot, () => snapshot);
}
