// The user's model pack, prepared while the game loads — not when the team cams first need it.
//
// One module-level cache of PARSED pack sources (glTF scenes with their textures decoded, and the clips
// of animation-library files), shared by the loading screen and every CamStage3D. preloadPackForMatch()
// is started with the match's other assets (assets.ts) and the loading screen waits for it, so when the
// cams open the stage only clones what is already in memory: no figure starts as the built-in operator
// and pops to its real model a moment later. A stage opened without the preload (or after it timed out)
// fills the same cache lazily, exactly as before.
import type * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { COMP_SLUGS } from '../../matchday/roster.ts';
import { parsePackGltf, loadAnimationClips, setPackTextureFetcher, setPackTextureBudget } from './model-pack-loader.ts';
import { loadUserPack, fetchPackFile } from './model-pack-source.ts';
import { characterFor, firstPersonFor, packHasContent, type ModelPack } from './model-packs.ts';
import type { MaterialTable } from './pack-materials.ts';
import type { GraphicsQuality } from './models-registry.ts';

const gltfCache = new Map<string, Promise<GLTF | null>>();
const animCache = new Map<string, Promise<THREE.AnimationClip[]>>();
let cacheKey = '';
let cachePack: ModelPack | null = null;

/** Longest texture edge per graphics quality: ten players × several 2048px maps each is the bulk of a
 *  dumped pack's cost (VRAM and upload stalls), and a monitor on the wall shows them small. */
export const packTextureBudget = (quality: GraphicsQuality): number => (quality === 'high' ? 1024 : 512);

/** Point the shared cache at a pack + quality; a different pack object (re-imported) or budget drops it. */
export function usePackCache(pack: ModelPack | null, quality: GraphicsQuality): void {
  const px = packTextureBudget(quality);
  const key = `${px}`;
  if (pack === cachePack && key === cacheKey) return;
  cachePack = pack; cacheKey = key;
  gltfCache.clear(); animCache.clear();
  setPackTextureFetcher(fetchPackFile); // sidecar textures come from the same local folder
  setPackTextureBudget(px);
}

/** A pack model, parsed once with its sidecar textures applied; instances are cloned from it. */
export function packSource(file: string, materials?: MaterialTable): Promise<GLTF | null> {
  let p = gltfCache.get(file);
  if (!p) { p = fetchPackFile(file).then((buf) => (buf ? parsePackGltf(buf, materials).catch(() => null) : null)).catch(() => null); gltfCache.set(file, p); }
  return p;
}
/** An animation-library file (first-person / weapon motion), parsed once into its clips. */
export function packAnimClips(file: string): Promise<THREE.AnimationClip[]> {
  let p = animCache.get(file);
  if (!p) { p = fetchPackFile(file).then((buf) => (buf ? loadAnimationClips(buf) : [])).catch(() => []); animCache.set(file, p); }
  return p;
}
/** Every source parsed so far (for a stage to pre-upload their textures). */
export async function loadedPackSources(): Promise<GLTF[]> {
  return (await Promise.all([...gltfCache.values()])).filter((g): g is GLTF => !!g);
}

const flat = (x: string): string => x.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Prop slots a match with these agents can show: the spike, bare kinds, and those agents' skills. */
export function propKeysInPlay(pack: ModelPack, agents: readonly string[]): string[] {
  const inPlay = new Set(agents.map(flat));
  return Object.keys(pack.props).filter((k) => { const i = k.indexOf(':'); return i < 0 || inPlay.has(flat(k.slice(0, i))); });
}

/**
 * Parse everything a match with `agents` can show: their bodies and first-person arms, every gun and its
 * motion files (which guns get bought is not known until rounds play), and the skill models in play.
 * Never rejects. Does nothing at "low" (the cams are off) or without a pack.
 */
export async function preloadPackForMatch(quality: GraphicsQuality, agents: readonly string[] = COMP_SLUGS): Promise<void> {
  if (quality === 'low') return;
  try {
    const { pack } = await loadUserPack();
    usePackCache(pack, quality);
    if (!packHasContent(pack)) return;
    const jobs: Array<Promise<unknown>> = [];
    for (const a of agents) {
      const ch = characterFor(pack, a, ''); if (ch) jobs.push(packSource(ch.file, ch.materials));
      const fp = firstPersonFor(pack, a); if (fp) jobs.push(packSource(fp.file, fp.materials));
    }
    for (const w of Object.values(pack.weapons)) jobs.push(packSource(w.file, w.materials));
    for (const f of [...Object.values(pack.animations.fp), ...Object.values(pack.animations.weapon)]) jobs.push(packAnimClips(f));
    for (const k of propKeysInPlay(pack, agents)) { const s = pack.props[k]!; jobs.push(packSource(s.file, s.materials)); }
    const t0 = performance.now();
    await Promise.all(jobs);
    console.info(`[assets] model pack ready: ${jobs.length} files in ${Math.round(performance.now() - t0)} ms`);
  } catch (e) { console.warn('[assets] model pack preload failed — models load when the cams open', e); }
}
