// External glTF model support for the team cams: load a licensed model named by the manifest
// (models-registry.ts), orient/scale it to our scene, and drive it from the same AnimState the
// procedural operators use — by cross-fading the model's own animation clips (mapped in the manifest's
// `retarget.clips`). This is the "retarget hook": most CC-licensed rigged characters ship named clips
// (Idle/Walk/Run/…), which we play; models with a bone rig but no clips fall back to the procedural
// operator at the call site. Anything that fails to load also falls back — the app never hard-depends
// on an external asset.
//
// NOTE: wired but not verified end-to-end in this environment (no licensed rigged test asset was
// available). The pure clip mapping below is unit-tested; integrating a real asset may need per-asset
// tuning of scale / yawDeg / clip names in sources.json. See docs/handoff/models-asset-pipeline.md.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { AnimState } from './models.ts';
import type { ModelEntry, AnimClipName } from './models-registry.ts';

/** Map our animation state to the clip we ask an external model to play. Pure (unit-tested). */
export function clipForState(st: AnimState): AnimClipName {
  if (st.name === 'dead') return 'death';
  switch (st.action) {
    case 'shoot': return 'shoot';
    case 'reload': return 'reload';
    case 'plant': return 'plant';
    case 'defuse': return 'defuse';
    case 'aim': case 'peek': return 'aim';
    case 'throw': return 'aim';
  }
  switch (st.locomotion) {
    case 'run': return 'run';
    case 'walk': return 'walk';
    case 'crouch': case 'crouchWalk': return 'crouch';
    default: return 'idle';
  }
}

const sharedLoader = new GLTFLoader();

/** Load and parse a GLB/GLTF from bytes (so the host controls fetching/caching). Rejects on bad data. */
export function loadGltfFromData(data: ArrayBuffer, loader: GLTFLoader = sharedLoader): Promise<GLTF> {
  return loader.parseAsync(data, '');
}

/**
 * Scale and face a loaded model to our convention (+X forward, feet on y=0, ~1.8 m tall). Uses the
 * entry's retarget.scale / yawDeg when given, else fits the height to 1.8 m. Mutates `scene`.
 */
export function orientExternal(scene: THREE.Object3D, entry: ModelEntry): void {
  const cfg = entry.retarget;
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const scale = cfg?.scale ?? (size.y > 1e-3 ? 1.8 / size.y : 1);
  scene.scale.multiplyScalar(scale);
  scene.rotation.y += THREE.MathUtils.degToRad(cfg?.yawDeg ?? 0);
  scene.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(scene);
  scene.position.y -= box2.min.y; // feet to the floor
  scene.updateMatrixWorld(true);
}

/**
 * A posable external operator: wraps a loaded glTF scene + its clips and drives them from AnimState.
 * Mirrors the subset of the procedural Operator that CamStage3D's Figure uses (root, animate), so a
 * Figure can hold either one. Weapons/abilities stay procedural and are attached by the caller when a
 * mount is provided; external agents without weapon mounts simply show the held pose in their clips.
 */
export class ExternalOperator {
  readonly root = new THREE.Group();
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<AnimClipName, THREE.AnimationAction>();
  private current: AnimClipName | null = null;
  private lastMs = 0;

  constructor(gltf: GLTF, entry: ModelEntry) {
    const scene = gltf.scene;
    orientExternal(scene, entry);
    this.root.add(scene);
    this.mixer = new THREE.AnimationMixer(scene);
    const byName = new Map(gltf.animations.map((c) => [c.name, c] as const));
    const clipMap = entry.retarget?.clips ?? {};
    // register each of our clip names that the manifest maps to a real glTF clip
    for (const [ourName, glbName] of Object.entries(clipMap) as [AnimClipName, string][]) {
      const clip = byName.get(glbName);
      if (clip) this.actions.set(ourName, this.mixer.clipAction(clip));
    }
    // if no explicit map, try matching our names case-insensitively against the clip names
    if (!this.actions.size) {
      for (const name of ['idle', 'walk', 'run', 'crouch', 'aim', 'shoot', 'reload', 'plant', 'defuse', 'death'] as AnimClipName[]) {
        const clip = gltf.animations.find((c) => c.name.toLowerCase().includes(name));
        if (clip) this.actions.set(name, this.mixer.clipAction(clip));
      }
    }
  }

  /** True when the model shipped at least one usable clip; otherwise the caller should fall back. */
  get hasClips(): boolean { return this.actions.size > 0; }

  /** Cross-fade toward the clip for `st` and advance the mixer to match time `tMs` (pauses on scrub). */
  animate(st: AnimState, tMs: number): void {
    let want = clipForState(st);
    if (!this.actions.has(want)) want = this.actions.has('idle') ? 'idle' : [...this.actions.keys()][0]!;
    if (want && want !== this.current) {
      const next = this.actions.get(want)!;
      next.reset().play();
      if (this.current) { const prev = this.actions.get(this.current)!; next.crossFadeFrom(prev, 0.18, false); }
      this.current = want;
    }
    const dt = Math.max(0, Math.min(0.1, (tMs - this.lastMs) / 1000)); // clamp (scrub / first frame)
    this.lastMs = tMs;
    this.mixer.update(dt);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.geometry?.dispose(); const mat = m.material; Array.isArray(mat) ? mat.forEach((x) => x.dispose()) : mat?.dispose(); }
    });
  }
}
