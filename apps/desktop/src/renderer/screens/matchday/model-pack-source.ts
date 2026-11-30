// Renderer-side loading of the user's local model pack: read pack.json + files through the platform
// bridge (main serves them read-only from assets/user-models/ or the installed userData/mods/models/),
// validate, and report budgets/warnings. The app ships and downloads NOTHING; this only loads what the
// user installed locally. Absent/broken → everything stays procedural.

import * as THREE from 'three';
import { bridge } from '../../platform.ts';
import { validatePack, type ModelPack, type PackIssue } from './model-packs.ts';
import type { GraphicsQuality } from './models-registry.ts';

export interface LoadedPackManifest { readonly pack: ModelPack; readonly issues: readonly PackIssue[] }

let cached: Promise<LoadedPackManifest> | null = null;
/** Load + validate the local pack.json (cached). `reload: true` bypasses the cache (viewer button). */
export function loadUserPack(reload = false): Promise<LoadedPackManifest> {
  if (reload || !cached) cached = bridge.packManifest().then((v) => validatePack(v)).catch(() => validatePack(null));
  return cached;
}

/** Read one pack file as an ArrayBuffer (for GLTFLoader.parseAsync), or null when absent. */
export async function fetchPackFile(file: string): Promise<ArrayBuffer | null> {
  try {
    const b = await bridge.packFile(file);
    if (!b) return null;
    const u8 = b instanceof Uint8Array ? b : new Uint8Array(b as ArrayBufferLike);
    return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  } catch { return null; }
}

// ── budgets (low-spec target) ───────────────────────────────────────────────────────────────────

/** Per-model triangle / texture budgets by quality. "low" never loads user models (2D only). */
export const PACK_BUDGET: Record<Exclude<GraphicsQuality, 'low'>, { tris: number; texPx: number }> = {
  medium: { tris: 40_000, texPx: 1024 },
  high: { tris: 90_000, texPx: 2048 },
};

export interface SlotSummary {
  readonly tris: number;
  readonly textures: number;
  readonly maxTexPx: number;
  readonly estBytes: number;   // rough GPU memory: textures (w*h*4) + geometry attributes
  readonly warnings: string[]; // Korean; over-budget notes
}

/** Measure a loaded model's geometry/texture cost and flag anything over the quality's budget. */
export function summarizeSlot(root: THREE.Object3D, quality: Exclude<GraphicsQuality, 'low'>): SlotSummary {
  let tris = 0, textures = 0, maxTexPx = 0, estBytes = 0;
  const seenTex = new Set<THREE.Texture>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry;
    const count = g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0);
    tris += count / 3;
    for (const attr of Object.values(g.attributes)) estBytes += (attr as THREE.BufferAttribute).array.byteLength;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
      const tex = (mat as unknown as Record<string, THREE.Texture | null>)[key];
      if (tex && tex.image && !seenTex.has(tex)) {
        seenTex.add(tex); textures++;
        const w = (tex.image as { width?: number }).width ?? 0, h = (tex.image as { height?: number }).height ?? 0;
        maxTexPx = Math.max(maxTexPx, w, h); estBytes += w * h * 4;
      }
    }
  });
  tris = Math.round(tris);
  const budget = PACK_BUDGET[quality];
  const warnings: string[] = [];
  if (tris > budget.tris) warnings.push(`삼각형 ${tris.toLocaleString()}개가 "${quality}" 예산(${budget.tris.toLocaleString()})을 넘습니다 — 저사양에서 느려질 수 있습니다`);
  if (maxTexPx > budget.texPx) warnings.push(`텍스처 ${maxTexPx}px가 "${quality}" 예산(${budget.texPx}px)을 넘습니다 — 자동 축소됩니다`);
  return { tris, textures, maxTexPx, estBytes, warnings };
}

/** Runtime texture downscale for the "medium" tier (and over-budget "high"): redraw any texture larger
 *  than `maxPx` into a smaller canvas. Light-weight (no deps); heavier mesh LOD is the offline
 *  gltf-optimize.mjs script's job. Mutates the materials' textures in place. */
export function downscaleTextures(root: THREE.Object3D, maxPx: number): number {
  let changed = 0;
  const done = new Set<THREE.Texture>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'] as const) {
      const tex = (mat as unknown as Record<string, THREE.Texture | null>)[key];
      if (!tex || !tex.image || done.has(tex)) continue;
      done.add(tex);
      const img = tex.image as { width?: number; height?: number };
      const w = img.width ?? 0, h = img.height ?? 0;
      const big = Math.max(w, h);
      if (big <= maxPx || big === 0) continue;
      const s = maxPx / big;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * s)); canvas.height = Math.max(1, Math.round(h * s));
        canvas.getContext('2d')!.drawImage(tex.image as CanvasImageSource, 0, 0, canvas.width, canvas.height);
        tex.image = canvas; tex.needsUpdate = true; changed++;
      } catch { /* some sources (compressed/ktx2) are not drawable — leave them */ }
    }
  });
  return changed;
}
