// Turn a validated user model pack (model-packs.ts) into renderable slot objects for the team cams:
// a 3rd-person character, first-person arms, and a weapon with sockets + a muzzle point. Each is driven
// by the same AnimState the procedural models use (clips are cross-faded; a missing clip leaves the
// procedural pose to cover it). Anything that fails to load returns null, so the renderer falls back to
// the original procedural model — the app never hard-depends on a pack.
//
// Files are supplied as ArrayBuffers by the host (the renderer fetches from the local pack folder; the
// dev viewer reads the same way), so this module stays free of fs/IPC and is unit-testable with
// synthetic glTFs. It ships and renders NO content of its own — only what a user installs locally.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AnimState, Locomotion } from './models.ts';
import { clipForState } from './models-external.ts';
import { HumanoidRetarget } from './pack-retarget.ts';
import { autoFpClips, autoWeaponClips } from './pack-import.ts';
import { humanoidIsDrivable, type CharacterSlot, type WeaponSlot, type FirstPersonSlot, type PropSlot, type CharClip, type FpClip, type WeaponClip, type Axis, type Vec3Offset } from './model-packs.ts';

import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { matchName, looseName, clipTimeScales, type MaterialTable, type MaterialTextures, type SlotFixups, type WeaponTiming } from './pack-materials.ts';

const sharedLoader = new GLTFLoader();

// ── sidecar textures (pack-materials.ts): images the glTF names by material but does not embed ──────

type PackFetch = (file: string) => Promise<ArrayBuffer | null>;
let packFetch: PackFetch | null = null;
/** The host supplies how pack files are read (renderer: the local pack folder via the platform bridge). */
export function setPackTextureFetcher(f: PackFetch | null): void { packFetch = f; texCache.clear(); }
const texCache = new Map<string, Promise<THREE.Texture | null>>();
/** Longest-edge cap for sidecar textures, applied AT DECODE (0 = no cap). Dumped models ship 2048px
 *  maps × 4 roles per material; uploaded as-is a ten-player match is gigabytes of VRAM and long upload
 *  stalls. The match sets this from the graphics quality; the import preview leaves it uncapped. */
let texMaxPx = 0;
export function setPackTextureBudget(maxPx: number): void {
  const px = Math.max(0, Math.floor(maxPx));
  if (px !== texMaxPx) { texMaxPx = px; texCache.clear(); }
}

/** Mean luminance (0..1) of a bitmap, from an 8×8 downsample; null when it cannot be read. */
function meanLuminance(bmp: ImageBitmap): number | null {
  try {
    const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(8, 8) : Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
    const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0, 8, 8);
    const d = ctx.getImageData(0, 0, 8, 8).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!) * (d[i + 3]! / 255);
    return sum / (64 * 255);
  } catch { return null; }
}

async function decodeTexture(path: string, buf: ArrayBuffer): Promise<THREE.Texture | null> {
  if (/\.tga$/i.test(path)) { const t = new TGALoader().parse(buf); t.needsUpdate = true; return t; }
  if (/\.(png|jpe?g|webp)$/i.test(path) && typeof createImageBitmap === 'function') {
    const type = /\.png$/i.test(path) ? 'image/png' : /\.webp$/i.test(path) ? 'image/webp' : 'image/jpeg';
    let bmp = await createImageBitmap(new Blob([buf], { type }), { imageOrientation: 'none' } as ImageBitmapOptions);
    const big = Math.max(bmp.width, bmp.height);
    if (texMaxPx > 0 && big > texMaxPx) {
      const k = texMaxPx / big;
      const small = await createImageBitmap(bmp, { resizeWidth: Math.max(1, Math.round(bmp.width * k)), resizeHeight: Math.max(1, Math.round(bmp.height * k)), resizeQuality: 'medium' });
      bmp.close(); bmp = small;
    }
    const t = new THREE.Texture(bmp as unknown as HTMLImageElement);
    const lum = meanLuminance(bmp); if (lum != null) t.userData.meanLum = lum;
    t.needsUpdate = true; return t;
  }
  return null; // dds / ktx2: not decoded here (convert to png)
}

function packTexture(path: string): Promise<THREE.Texture | null> {
  let p = texCache.get(path);
  if (!p) {
    const f = packFetch;
    p = f ? f(path).then((buf) => (buf ? decodeTexture(path, buf) : null)).catch(() => null) : Promise.resolve(null);
    texCache.set(path, p);
  }
  return p;
}

const EMISSIVE_MASK_MAX_MEAN = 0.35;
const ROLE_PROPS: Record<keyof MaterialTextures, ReadonlyArray<'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'emissiveMap' | 'aoMap'>> = {
  map: ['map'], normalMap: ['normalMap'], roughnessMap: ['roughnessMap'], metalnessMap: ['metalnessMap'],
  emissiveMap: ['emissiveMap'], aoMap: ['aoMap'],
  // packed occlusion/roughness/metal: three reads R for AO, G for roughness, B for metalness
  ormMap: ['aoMap', 'roughnessMap', 'metalnessMap'],
};

/**
 * Put a slot's sidecar textures on the matching materials of a loaded scene (glTF texture convention:
 * no Y flip). Materials without a row keep what the glTF gave them. Returns how many maps were set.
 */
export async function applyPackMaterials(root: THREE.Object3D, table: MaterialTable | undefined): Promise<number> {
  if (!table || !packFetch) return 0;
  const names = Object.keys(table);
  const mats = new Set<THREE.MeshStandardMaterial>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) if ((mat as THREE.MeshStandardMaterial)?.isMeshStandardMaterial) mats.add(mat as THREE.MeshStandardMaterial);
  });
  let set = 0;
  await Promise.all([...mats].map(async (mat) => {
    const row = matchName(mat.name, names);
    if (!row) return;
    for (const [role, path] of Object.entries(table[row]!) as Array<[keyof MaterialTextures, string]>) {
      const tex = await packTexture(path);
      if (!tex) continue;
      // An emissive MASK is mostly black with a few lit details. Exporters also write a uniform (often
      // pure white) placeholder when the material has no emissive — applied, it washes the whole model
      // out to flat white. A mostly-bright map is not a mask: leave the material unlit by it.
      if (role === 'emissiveMap' && typeof tex.userData.meanLum === 'number' && tex.userData.meanLum > EMISSIVE_MASK_MAX_MEAN) continue;
      tex.flipY = false;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      if (role === 'map' || role === 'emissiveMap') tex.colorSpace = THREE.SRGBColorSpace;
      for (const prop of ROLE_PROPS[role]) {
        mat[prop] = tex; set++;
        if (prop === 'map') mat.color.set(0xffffff);
        if (prop === 'emissiveMap') mat.emissive.set(0xffffff);
        if (prop === 'roughnessMap') mat.roughness = 1;
        if (prop === 'metalnessMap') mat.metalness = 1;
      }
      tex.needsUpdate = true;
    }
    mat.needsUpdate = true;
  }));
  return set;
}

/** Parse a pack glTF and apply its slot's sidecar textures (if any). */
export async function parsePackGltf(data: ArrayBuffer, table: MaterialTable | undefined, loader?: GLTFLoader): Promise<GLTF> {
  const g = await parseGltf(data, loader);
  await applyPackMaterials(g.scene, table).catch(() => 0);
  return g;
}
export function parseGltf(data: ArrayBuffer, loader: GLTFLoader = sharedLoader): Promise<GLTF> { return loader.parseAsync(data, ''); }

// ── animation-only library files (FP_<Gun>.glb / GN_<Gun>.glb) ─────────────────────────────────────
// A dumped motion file carries just clips (no mesh), authored on the same skeleton a rig uses. We parse
// it ONCE, map its clip names to our fire/reload/equip/inspect/idle slots (the import synonym matcher,
// so "FP_Core_AK_S0_Fire" → fire, "…IdleAdd" → idle, "Fire" beats "FireAdd"), and hand the matched
// THREE.AnimationClips to a loaded rig, which binds them by bone name. Never shown on its own.

/** One matched library clip: our slot name + the actual THREE.AnimationClip to bind by bone name. */
export interface MappedAnimClip<T extends string> { readonly slot: T; readonly clip: THREE.AnimationClip }

/** Parse an animation-only glTF to its clips (no materials/mesh needed). Empty on any failure. */
export async function loadAnimationClips(data: ArrayBuffer, loader?: GLTFLoader): Promise<THREE.AnimationClip[]> {
  try { const g = await parseGltf(data, loader); return g.animations ?? []; } catch { return []; }
}

/** Map parsed clips to a target rig's slots by name (fp: equip/idle/fire/reload/inspect/ability; weapon:
 *  fire/reload/equip/inspect), reusing the import clip-synonym matcher. Pure given the clip list. */
export function mapAnimClips<T extends 'fp' | 'weapon'>(clips: readonly THREE.AnimationClip[], target: T): Array<MappedAnimClip<T extends 'fp' ? FpClip : WeaponClip>> {
  const byName = new Map(clips.map((c) => [c.name, c] as const));
  const mapped = (target === 'fp' ? autoFpClips : autoWeaponClips)(clips.map((c) => c.name)).clips as Record<string, string>;
  const out: Array<MappedAnimClip<FpClip | WeaponClip>> = [];
  for (const [slot, glbName] of Object.entries(mapped)) { const clip = byName.get(glbName); if (clip) out.push({ slot: slot as FpClip | WeaponClip, clip }); }
  return out as Array<MappedAnimClip<T extends 'fp' ? FpClip : WeaponClip>>;
}

/** Build a PackCharacter from a SHARED, already-parsed source glTF by deep-cloning its scene (skeleton
 *  and all) with SkeletonUtils, so N figures from one file parse once and clone cheaply, each with an
 *  independent skeleton + mixer. The source scene is never mutated (each clone orients itself). */
export function instanceCharacter(source: GLTF, slot: CharacterSlot): PackCharacter {
  const scene = cloneSkinned(source.scene);
  return new PackCharacter({ scene, animations: source.animations } as unknown as GLTF, slot);
}

/** A PackWeapon / PackProp from a SHARED parsed source (skeleton-aware clone), so ten figures carrying
 *  the same gun — or a skill used many times — parse and upload it once. */
export function instanceWeapon(source: GLTF, slot: WeaponSlot): PackWeapon {
  return new PackWeapon({ scene: cloneSkinned(source.scene), animations: source.animations } as unknown as GLTF, slot);
}
export function instanceFirstPerson(source: GLTF, slot: FirstPersonSlot): PackFirstPerson {
  return new PackFirstPerson({ scene: cloneSkinned(source.scene), animations: source.animations } as unknown as GLTF, slot);
}
export function instanceProp(source: GLTF, slot: PropSlot): PackProp {
  return new PackProp({ scene: cloneSkinned(source.scene), animations: source.animations } as unknown as GLTF, slot);
}

const AXIS_VEC: Record<Axis, THREE.Vector3> = {
  '+x': new THREE.Vector3(1, 0, 0), '-x': new THREE.Vector3(-1, 0, 0),
  '+y': new THREE.Vector3(0, 1, 0), '-y': new THREE.Vector3(0, -1, 0),
  '+z': new THREE.Vector3(0, 0, 1), '-z': new THREE.Vector3(0, 0, -1),
};
/** Quaternion rotating a model whose "forward" is `axis` so that forward points +X (our convention). */
export function forwardQuat(axis: Axis): THREE.Quaternion {
  return new THREE.Quaternion().setFromUnitVectors(AXIS_VEC[axis], AXIS_VEC['+x']);
}

/** Scale, face +X and drop the feet to y=0 (minus the slot's originY nudge). Mutates `scene`. */
export function orientCharacter(scene: THREE.Object3D, scale: number, forwardAxis: Axis, originY: number): void {
  scene.scale.multiplyScalar(scale || 1);
  scene.quaternion.premultiply(forwardQuat(forwardAxis));
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  if (Number.isFinite(box.min.y)) scene.position.y -= box.min.y + (originY || 0);
  scene.updateMatrixWorld(true);
}

/** Assemble a loaded scene the way its sidecar says (pack-materials.ts SlotFixups): hang loose parts on
 *  their bones and hide helper materials. Idempotent; unknown names are skipped. Mutates `scene`. */
export function applyFixups(scene: THREE.Object3D, fixups: SlotFixups | undefined): void {
  if (!fixups) return;
  const find = (root: THREE.Object3D, name: string, bone: boolean): THREE.Object3D | null => {
    const key = normName(name); let hit: THREE.Object3D | null = null;
    root.traverse((o) => { if (!hit && o !== root && normName(o.name) === key && (!bone || (o as THREE.Bone).isBone)) hit = o; });
    return hit;
  };
  for (const a of fixups.attach ?? []) {
    const obj = find(scene, a.object, false);
    const scope = (a.target ? find(scene, a.target, false) : null) ?? scene;
    const bone = find(scope, a.bone, true) ?? find(scene, a.bone, true);
    if (!obj || !bone || obj === bone) continue;
    let inside = false; obj.traverse((o) => { if (o === bone) inside = true; });
    if (inside) continue; // never parent a node under its own descendant
    bone.add(obj);
    obj.position.set(a.pos?.[0] ?? 0, a.pos?.[1] ?? 0, a.pos?.[2] ?? 0);
    const d = THREE.MathUtils.degToRad;
    obj.rotation.set(d(a.rotDeg?.[0] ?? 0), d(a.rotDeg?.[1] ?? 0), d(a.rotDeg?.[2] ?? 0));
  }
  const hide = new Set((fixups.hideMaterials ?? []).map(looseName));
  if (hide.size) scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (mats.length && mats.every((x) => x && hide.has(looseName(x.name)))) m.visible = false;
  });
}

/** A bone whose sanitised name equals `key` exactly (not a suffix match — "Camera", not "VFX_Camera"). */
function exactBone(root: THREE.Object3D, key: string): THREE.Bone | null {
  let hit: THREE.Bone | null = null;
  root.traverse((o) => { if (!hit && (o as THREE.Bone).isBone && normName(o.name) === key) hit = o as THREE.Bone; });
  return hit;
}

/** Strip to [a-z0-9] so a stored glTF name (e.g. "mixamorig:Hips") still matches the bone GLTFLoader
 *  created after sanitising it ("mixamorigHips"). */
const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Find a bone / object by exact name, then case-insensitive suffix, then sanitiser-tolerant equality
 *  (GLTFLoader drops ':'/'.' from node names, so the pack's stored names need a looser compare). */
export function findByName(root: THREE.Object3D, name: string | undefined): THREE.Object3D | null {
  if (!name) return null;
  let hit = root.getObjectByName(name) ?? null;
  if (hit) return hit;
  const low = name.toLowerCase();
  root.traverse((o) => { if (!hit && o.name && (o.name.toLowerCase() === low || o.name.toLowerCase().endsWith(`:${low}`) || o.name.toLowerCase().endsWith(low))) hit = o; });
  if (hit) return hit;
  const key = normName(name);
  root.traverse((o) => { if (!hit && o.name && normName(o.name) === key) hit = o; });
  return hit;
}

function offsetObject(o: Vec3Offset): THREE.Group {
  const g = new THREE.Group();
  if (o.pos) g.position.set(o.pos[0], o.pos[1], o.pos[2]);
  if (o.rot) g.rotation.set(o.rot[0], o.rot[1], o.rot[2]);
  return g;
}

const countTris = (root: THREE.Object3D): number => {
  let n = 0; root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { const g = m.geometry; n += (g.index ? g.index.count : g.getAttribute('position')?.count ?? 0) / 3; } });
  return Math.round(n);
};

// ── 3rd-person character ────────────────────────────────────────────────────────────────────────

/** A pack character: a loaded skinned model driven by AnimState via its own clips, with a weapon
 *  socket bone for attaching a pack/procedural weapon. Falls back (caller checks hasClips). */
export class PackCharacter {
  readonly root = new THREE.Group();
  readonly tris: number;
  weaponSocket: THREE.Object3D | null;
  /** Names of CHAR_CLIPS the pack mapped but the glTF did not contain (for the viewer's warnings). */
  readonly missingClips: CharClip[] = [];
  readonly missingBones: string[] = [];
  /** Humanoid roles the procedural retarget resolved (for the viewer: "자동 모션 구동 본 N개"). */
  readonly retargetRoles: string[] = [];
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<CharClip, THREE.AnimationAction>();
  private current: CharClip | null = null;
  private lastMs = 0;
  /** When the model has a humanoid map, this drives states with no clip from the procedural motion. */
  private readonly retarget: HumanoidRetarget | null = null;

  constructor(gltf: GLTF, slot: CharacterSlot) {
    applyFixups(gltf.scene, slot.fixups);
    orientCharacter(gltf.scene, slot.scale, slot.forwardAxis, slot.originY);
    this.root.add(gltf.scene);
    this.tris = countTris(gltf.scene);
    this.mixer = new THREE.AnimationMixer(gltf.scene);
    const byName = new Map(gltf.animations.map((c) => [c.name, c] as const));
    for (const [ourClip, glbName] of Object.entries(slot.clips) as [CharClip, string][]) {
      const clip = byName.get(glbName);
      if (clip) this.actions.set(ourClip, this.mixer.clipAction(clip)); else this.missingClips.push(ourClip);
    }
    // a rig with a right-hand "weapon point" bone (a child of the hand) carries the gun there; a stored
    // root-level weapon bone would leave it floating at the hips while the arms aim
    this.weaponSocket = findByName(gltf.scene, slot.bones.weaponSocket);
    for (const [slotName, boneName] of Object.entries(slot.bones)) if (!findByName(gltf.scene, boneName)) this.missingBones.push(`${slotName}=${boneName}`);
    // procedural motion retarget: drive clipless states from the original motion system
    if (humanoidIsDrivable(slot.humanoid)) {
      try {
        const rt = new HumanoidRetarget(gltf.scene, slot.humanoid!, undefined, this.root);
        if (rt.active) {
          this.retarget = rt; this.retargetRoles = rt.roles.slice();
          // Procedurally posed arms carry the gun in the right HAND. A rig's dedicated weapon bones
          // (weapon master / weapon point) only sit in the hand when one of its own clips puts them
          // there; unanimated they rest at the bind position and the gun floats beside the body.
          const hand = findByName(gltf.scene, slot.humanoid?.handR ?? slot.bones.handR);
          if (hand) this.weaponSocket = hand;
        }
      } catch { this.retarget = null; }
    }
  }

  /**
   * Point a weapon mount (a child of the weapon socket) along the character's facing. With procedural
   * motion the hand bone's own orientation is whatever the arm solve left it, so a gun rigidly following
   * it points anywhere; the hand gives the POSITION, the body the DIRECTION. `forwardLocal` is the
   * weapon's muzzle direction in its own space. No-op for clip-driven characters (the clip owns the hand).
   */
  aimWeaponMount(mount: THREE.Object3D, forwardLocal: THREE.Vector3): void {
    if (!this.retarget || !mount.parent) return;
    const align = _q1;
    if (forwardLocal.x < -0.999) align.setFromAxisAngle(_yAxis, Math.PI); // exactly backwards: turn about up, keep the gun upright
    else align.setFromUnitVectors(_v1.copy(forwardLocal).normalize(), _xAxis);
    this.root.updateWorldMatrix(true, false);
    this.root.getWorldQuaternion(_q2).multiply(align);        // desired world orientation
    mount.parent.updateWorldMatrix(true, false);
    mount.quaternion.copy(mount.parent.getWorldQuaternion(_q3).invert().multiply(_q2));
  }

  get hasClips(): boolean { return this.actions.size > 0; }
  /** True when clipless states are filled by the procedural motion retarget. */
  get hasRetarget(): boolean { return !!this.retarget; }
  /** Match the reference arms to the carried weapon (sidearm vs long gun). */
  setWeaponClass(cls: import('./models.ts').WeaponClass): void { this.retarget?.setWeapon(cls); }

  /** Play (cross-fade to) a specific clip as the mixer underlay, or stop if null. */
  private setUnderlay(want: CharClip | null): void {
    if (want === this.current) return;
    if (!want) { if (this.current) this.actions.get(this.current)!.fadeOut(0.15); this.current = null; return; }
    const next = this.actions.get(want); if (!next) return;
    next.reset().play();
    if (this.current) next.crossFadeFrom(this.actions.get(this.current)!, 0.18, false);
    this.current = want;
  }

  animate(st: AnimState, tMs: number, phase = 0): void {
    const dt = Math.max(0, Math.min(0.1, (tMs - this.lastMs) / 1000));
    this.lastMs = tMs;
    if (!this.retarget) {
      // clip-only pack (original behaviour): one full-body clip, idle/first as fallback
      let want = clipForState(st) as CharClip;
      if (!this.actions.has(want)) want = this.actions.has('idle') ? 'idle' : ([...this.actions.keys()][0] as CharClip);
      this.setUnderlay(want ?? null);
      this.mixer.update(dt);
      return;
    }
    // humanoid retarget: split upper/lower, clip where present, procedural where not
    const plan = this.planRegions(st);
    this.setUnderlay(plan.underlay);
    this.mixer.update(dt);
    this.retarget.pose(st, tMs, phase, { lower: plan.lowerProc, upper: plan.upperProc });
  }

  /** Decide which single clip the mixer plays as the underlay, and which body regions the procedural
   *  motion fills (a region with its clip present uses the clip; otherwise procedural). */
  private planRegions(st: AnimState): { underlay: CharClip | null; lowerProc: boolean; upperProc: boolean } {
    const has = (c: CharClip) => this.actions.has(c);
    if (st.name === 'dead') {
      return has('death') ? { underlay: 'death', lowerProc: false, upperProc: false } : { underlay: null, lowerProc: true, upperProc: true };
    }
    const loco = LOCO_CLIP[st.locomotion];
    // plant / defuse kneel with the whole body
    if (st.action === 'plant' || st.action === 'defuse') {
      return has(st.action) ? { underlay: st.action, lowerProc: false, upperProc: false } : { underlay: has('idle') ? 'idle' : null, lowerProc: true, upperProc: true };
    }
    const actClip = ACTION_CLIP[st.action];
    const upperName: CharClip = actClip ?? loco;
    const lowerProc = !has(loco);
    const upperProc = !has(upperName);
    // prefer a clip-driven region as the single underlay so its bones animate; else idle underlay
    const underlay: CharClip | null = has(upperName) ? upperName : has(loco) ? loco : has('idle') ? 'idle' : null;
    return { underlay, lowerProc, upperProc };
  }

  dispose(): void { this.mixer.stopAllAction(); this.retarget?.dispose(); disposeTree(this.root); }
}

const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _v1 = new THREE.Vector3(), _xAxis = new THREE.Vector3(1, 0, 0), _yAxis = new THREE.Vector3(0, 1, 0);

/** Locomotion → character clip name. */
const LOCO_CLIP: Record<Locomotion, CharClip> = { idle: 'idle', walk: 'walk', run: 'run', crouch: 'crouch', crouchWalk: 'crouch' };
/** Action → character clip name (null for 'none'/'peek' which reuse aim/locomotion). */
const ACTION_CLIP: Record<AnimState['action'], CharClip | null> = {
  none: null, aim: 'aim', peek: 'aim', shoot: 'shoot', reload: 'reload', plant: 'plant', defuse: 'defuse', throw: 'throw',
};

// ── weapon ────────────────────────────────────────────────────────────────────────────────────

/** A pack weapon: a loaded mesh with 3rd/1st-person socket offsets, a muzzle point (flash/tracer
 *  origin) and optional fire/reload/equip clips synced to engine events. */
export class PackWeapon {
  readonly tpMount = new THREE.Group();  // parent at the 3rd-person hand socket
  readonly fpMount = new THREE.Group();  // parent at the 1st-person hand socket
  readonly muzzle = new THREE.Object3D();
  /** Muzzle direction in the weapon's own space (from the slot's muzzle point; +X when unknown). */
  readonly forward = new THREE.Vector3(1, 0, 0);
  readonly tris: number;
  private readonly model: THREE.Object3D;
  private readonly fpModel: THREE.Object3D;
  private readonly flashMesh: THREE.Mesh;
  /** One mixer + action set per view model (3rd-person, 1st-person): a dumped gun is a skinned mesh
   *  with its own skeleton, so each view needs its own bones (SkeletonUtils clone) and its own playback. */
  private readonly views: Array<{ model: THREE.Object3D; mixer: THREE.AnimationMixer | null; actions: Map<WeaponClip, THREE.AnimationAction> }> = [];
  readonly missingClips: WeaponClip[] = [];
  private lastMs = 0;

  constructor(gltf: GLTF, slot: WeaponSlot) {
    applyFixups(gltf.scene, slot.fixups);
    this.model = gltf.scene;
    this.tris = countTris(gltf.scene);
    const tpOff = offsetObject(slot.tpSocket), fpOff = offsetObject(slot.fpSocket);
    tpOff.add(this.model);
    this.tpMount.add(tpOff);
    // fp uses a clone so the same weapon can show in both views at once — a SKELETON-aware clone: a
    // plain Object3D.clone leaves the copy's skinned meshes bound to the original's bones, so the copy
    // renders wherever the original is (or nowhere) instead of in the first-person hands.
    const fpClone = cloneSkinned(this.model);
    this.fpModel = fpClone;
    fpOff.add(fpClone); this.fpMount.add(fpOff);
    if (slot.muzzle.pos) this.muzzle.position.set(slot.muzzle.pos[0], slot.muzzle.pos[1], slot.muzzle.pos[2]);
    if (this.muzzle.position.length() > 0.05) this.forward.copy(this.muzzle.position).normalize();
    this.model.add(this.muzzle);
    this.flashMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.05), new THREE.MeshBasicMaterial({ color: 0xffe9a8, transparent: true }));
    this.flashMesh.visible = false; this.muzzle.add(this.flashMesh);
    this.views.push({ model: this.model, mixer: null, actions: new Map() }, { model: this.fpModel, mixer: null, actions: new Map() });
    if (gltf.animations.length) {
      const byName = new Map(gltf.animations.map((c) => [c.name, c] as const));
      for (const [ourClip, glbName] of Object.entries(slot.clips) as [WeaponClip, string][]) {
        const clip = byName.get(glbName);
        if (!clip) { this.missingClips.push(ourClip); continue; }
        for (const v of this.views) { v.mixer ??= new THREE.AnimationMixer(v.model); v.actions.set(ourClip, v.mixer.clipAction(clip)); }
      }
    } else this.missingClips.push(...(Object.keys(slot.clips) as WeaponClip[]));
  }

  /** Layer a weapon animation library (GN_<Gun>.glb) onto this model: map its clip names to our
   *  fire/reload/equip/inspect slots and bind each by bone name, creating the mixer if the model shipped
   *  no clips of its own. Replaces matched slots so the right gun's motion plays. Returns added slots. */
  useAnimationClips(clips: readonly THREE.AnimationClip[], timing?: WeaponTiming): WeaponClip[] {
    const mapped = mapAnimClips(clips, 'weapon');
    if (!mapped.length) return [];
    const scale = clipTimeScales(Object.fromEntries(mapped.map((m) => [m.slot, m.clip.duration])), timing);
    for (const v of this.views) {
      v.mixer ??= new THREE.AnimationMixer(v.model);
      for (const { slot, clip } of mapped) {
        const prev = v.actions.get(slot); if (prev) prev.stop();
        const a = v.mixer.clipAction(clip); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = false; a.timeScale = scale[slot] ?? 1;
        v.actions.set(slot, a);
      }
    }
    return mapped.map((m) => m.slot);
  }

  /** Drive from AnimState: muzzle flash on a shot, a one-shot reload clip when reloading. */
  update(st: AnimState, tMs: number): void {
    this.flashMesh.visible = st.flash;
    this.flashMesh.scale.setScalar(0.8 + ((tMs * 7) % 5) / 6);
    const dt = Math.max(0, Math.min(0.1, (tMs - this.lastMs) / 1000));
    for (const v of this.views) {
      if (!v.mixer || !v.model.parent?.parent?.parent) continue; // only the view that is mounted somewhere
      const want: WeaponClip | null = st.action === 'reload' ? 'reload' : st.action === 'shoot' ? 'fire' : null;
      const a = want ? v.actions.get(want) : undefined;
      if (a && !a.isRunning()) a.reset().play();
      v.mixer.update(dt);
    }
    this.lastMs = tMs;
  }

  dispose(): void { for (const v of this.views) v.mixer?.stopAllAction(); disposeTree(this.tpMount); disposeTree(this.fpMount); }
}

// ── first-person arms ───────────────────────────────────────────────────────────────────────────

export class PackFirstPerson {
  readonly root = new THREE.Group();
  readonly camOffset: readonly [number, number, number];
  readonly fov: number;
  readonly weaponBone: THREE.Object3D | null;
  readonly tris: number;
  /** The rig's own eye: a camera riding the skeleton's "Camera" bone. First-person rigs authored around
   *  a camera bone (arms modelled in body space ~1.6 m up, the gun's motion files animating that bone for
   *  recoil/sway) must be viewed THROUGH it — a fixed camOffset puts the eye far from the arms. Null for
   *  rigs without one (those are placed by camOffset in front of the caller's camera). */
  readonly rigCamera: THREE.PerspectiveCamera | null = null;
  /** Extra rotation for a weapon hung on `weaponBone` (the weapon-master bone's axes differ from the gun's). */
  private readonly weaponYaw: number = 0;
  /** Per-weapon hold from the slot (sidecar): bone + rotation by weapon id. */
  private readonly held: Readonly<Record<string, { readonly bone?: string; readonly rotDeg?: readonly [number, number, number] }>>;
  private readonly sceneRoot: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();

  constructor(gltf: GLTF, slot: FirstPersonSlot) {
    applyFixups(gltf.scene, slot.fixups);
    this.root.add(gltf.scene);
    this.sceneRoot = gltf.scene;
    this.held = slot.held ?? {};
    this.camOffset = slot.camOffset; this.fov = slot.fov;
    this.tris = countTris(gltf.scene);
    let weaponBone = findByName(gltf.scene, slot.weaponBone);
    const camBone = exactBone(gltf.scene, 'camera');
    if (camBone) {
      // Camera-bone axes on these rigs: +X looks forward, +Z is up (so right is −Y). A three camera looks
      // down −Z with +Y up, +X right → its basis in the bone's frame is (X,Y,Z) = (−Y, +Z, −X).
      const cam = new THREE.PerspectiveCamera(slot.fov, 1, 0.01, 10);
      cam.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0)));
      camBone.add(cam);
      this.rigCamera = cam;
      // the same rigs carry the gun on the right "weapon master" bone, whose forward is +Z (gun models
      // point their muzzle down −X) → a quarter turn about Y
      const master = exactBone(gltf.scene, 'rweaponmaster');
      if (master) { weaponBone = master; this.weaponYaw = Math.PI / 2; }
      // skinned arms move far from their bind-pose bounds once posed; never cull the view model
      gltf.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.frustumCulled = false; });
    }
    this.weaponBone = weaponBone;
    this.mixer = new THREE.AnimationMixer(gltf.scene);
    const byName = new Map(gltf.animations.map((c) => [c.name, c] as const));
    for (const [ourClip, glbName] of Object.entries(slot.clips)) { const clip = byName.get(glbName as string); if (clip) this.actions.set(ourClip, this.mixer.clipAction(clip)); }
  }
  /** Slots currently driven by a weapon's FP animation library (vs the arms glTF's own clips). */
  private libClips = new Set<string>();

  /** Layer a carried weapon's first-person animation clips (FP_<Gun>.glb) onto the arms: map their names
   *  to our equip/idle/fire/reload/inspect/ability slots and bind each by bone name. Replaces any clips a
   *  previous weapon contributed, so a gun swap swaps the motion. The arms glTF's own clips (rare) stay
   *  for slots the library does not provide. Returns the slot names that got library clips. */
  useAnimationClips(clips: readonly THREE.AnimationClip[], timing?: WeaponTiming): FpClip[] {
    const mapped = mapAnimClips(clips, 'fp');
    const scale = clipTimeScales(Object.fromEntries(mapped.map((m) => [m.slot, m.clip.duration])), timing);
    // drop the previous weapon's library actions so stale motion never lingers
    for (const slot of this.libClips) { const a = this.actions.get(slot); if (a) { a.stop(); this.actions.delete(slot); } }
    this.libClips.clear();
    for (const { slot, clip } of mapped) { const a = this.mixer.clipAction(clip); a.timeScale = scale[slot] ?? 1; this.actions.set(slot, a); this.libClips.add(slot); }
    if (mapped.length) {
      // Nothing may keep playing across a motion swap. `current` is forgotten below, so an action left
      // running here (one of the arms' own clips, e.g. a skill animation) would never be faded out and
      // would blend into every pose from then on — the gun drifting off its hold.
      this.mixer.stopAllAction();
      this.current = null; this.currentName = ''; this.transientUntil = 0;
    }
    return mapped.map((m) => m.slot);
  }

  /** Diagnostics: where the weapon bone sits and points in the rig camera's space (x right, y up, −z
   *  ahead), plus every action still contributing. A held gun reads roughly ahead = [0, 0, −1]. */
  debugPose(): { weaponPos: number[]; weaponDir: number[]; active: string[] } | null {
    const cam = this.rigCamera, wb = this.weaponBone;
    if (!cam || !wb) return null;
    this.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(cam.matrixWorld).invert();
    const r = (v: THREE.Vector3) => v.toArray().map((x) => Math.round(x * 100) / 100);
    const pos = new THREE.Vector3().setFromMatrixPosition(wb.matrixWorld).applyMatrix4(inv);
    const dir = new THREE.Vector3(0, 0, 1).transformDirection(wb.matrixWorld).transformDirection(inv);
    const active = [...this.actions.entries()].filter(([, a]) => a.isRunning()).map(([k, a]) => `${k}:${a.getEffectiveWeight().toFixed(2)}${a.paused ? 'p' : ''}`);
    return { weaponPos: r(pos), weaponDir: r(dir), active };
  }

  /** Slot names currently supplied by a weapon's FP animation library (for diagnostics / e2e). */
  get fpAnimSlots(): FpClip[] { return [...this.libClips] as FpClip[]; }

  get hasClips(): boolean { return this.actions.size > 0; }
  hasClip(clip: string): boolean { return this.actions.has(clip); }
  /** The FP clip currently crossfaded in (for tests / diagnostics). */
  get activeClip(): string { return this.currentName; }
  play(clip: string): void { const a = this.actions.get(clip); if (a && !a.isRunning()) a.reset().play(); }
  update(dtMs: number): void { this.mixer.update(Math.max(0, Math.min(0.1, dtMs / 1000))); }

  private lastMs = 0;
  private current: THREE.AnimationAction | null = null;
  private currentName = '';
  private transientUntil = 0; // a one-shot clip (equip / ability / inspect) plays until here
  private prevAction: AnimState['action'] | '' = '';
  private lastInspectMs = -1e9;

  /** Crossfade to a clip. Continuous clips loop; `once` plays one shot and clamps. Returns false (no
   *  change) when the clip is absent, so callers can fall back. Skips a no-op re-activation. */
  private activate(name: string, once: boolean): boolean {
    const a = this.actions.get(name);
    if (!a) return false;
    if (this.current === a && a.isRunning()) return true;
    a.reset();
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
    a.clampWhenFinished = once;
    a.play();
    if (this.current && this.current !== a) this.current.crossFadeTo(a, 0.1, false);
    this.current = a; this.currentName = name;
    return true;
  }

  /** Play a one-shot clip (equip / ability / inspect) and hold it until it ends. */
  private playTransient(name: string, tMs: number): boolean {
    if (!this.activate(name, true)) return false;
    this.transientUntil = tMs + ((this.current?.getClip().duration ?? 0.4) / Math.max(0.01, this.current?.timeScale ?? 1)) * 1000;
    return true;
  }

  /** Weapon-swap transition: play the equip clip once (no-op without one). */
  triggerEquip(tMs: number): void { this.playTransient('equip', tMs); }

  /**
   * Drive the arms from the match animation state and round phase, wiring engine events to FP clips:
   * a shot → fire, reloading → reload, an ability/skill use (throw) → the ability clip (once), and an
   * idle moment in the buy phase → an occasional inspect. Every clip falls back to idle when absent;
   * advances the mixer to match time (pauses on scrub). Equip is triggered on a weapon swap via
   * triggerEquip from the cam stage.
   */
  driveState(st: AnimState, tMs: number, opts?: { buyPhase?: boolean }): void {
    const action = st.action;
    if (action === 'shoot') { this.transientUntil = 0; if (!this.activate('fire', false)) this.activate('idle', false); }
    else if (action === 'reload') { this.transientUntil = 0; if (!this.activate('reload', false)) this.activate('idle', false); }
    else if (action === 'throw') { if (this.prevAction !== 'throw') this.playTransient('ability', tMs); if (tMs >= this.transientUntil) this.activate('idle', false); }
    else if (tMs < this.transientUntil) { /* let the current one-shot (equip / ability / inspect) finish */ }
    else if (opts?.buyPhase && tMs - this.lastInspectMs > 7000 && this.actions.has('inspect')) { if (this.playTransient('inspect', tMs)) this.lastInspectMs = tMs; }
    else this.activate('idle', false);
    this.prevAction = action;
    this.mixer.update(Math.max(0, Math.min(0.1, (tMs - this.lastMs) / 1000)));
    this.lastMs = tMs;
  }
  /** Hang a weapon (pack weapon's fpMount or a procedural weapon) on the arms' weapon bone / root. */
  attachWeapon(obj: THREE.Object3D | null, weaponId?: string): void {
    // drop whatever is held now (it may hang on a different bone than the next weapon)
    for (const c of this.heldNow) c.parent?.remove(c);
    this.heldNow.length = 0;
    const hold = weaponId ? this.held[weaponId] : undefined;
    const parent = (hold?.bone ? findByName(this.sceneRoot, hold.bone) : null) ?? this.weaponBone ?? this.root;
    for (let i = parent.children.length - 1; i >= 0; i--) { const c = parent.children[i]!; if (c.userData.fpWeapon) parent.remove(c); }
    if (!obj) return;
    obj.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.frustumCulled = false; });
    if (!this.weaponYaw && !hold?.rotDeg) { obj.userData.fpWeapon = true; parent.add(obj); this.heldNow.push(obj); return; }
    const holder = new THREE.Group();
    this.heldNow.push(holder);
    const d = THREE.MathUtils.degToRad;
    if (hold?.rotDeg) holder.rotation.set(d(hold.rotDeg[0]), d(hold.rotDeg[1]), d(hold.rotDeg[2]));
    else holder.rotation.y = this.weaponYaw;
    holder.userData.fpWeapon = true;
    holder.add(obj); parent.add(holder);
  }
  private readonly heldNow: THREE.Object3D[] = [];
  /** Fit the rig camera to a monitor: `fov` is the HORIZONTAL view-model field of view there, so the
   *  arms and gun keep their framing on a portrait monitor as on a wide one. */
  fitRigCamera(aspect: number): void {
    const cam = this.rigCamera; if (!cam) return;
    const h = THREE.MathUtils.degToRad(this.fov);
    cam.fov = Math.min(100, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(h / 2) / Math.max(0.2, aspect))));
    cam.aspect = aspect; cam.updateProjectionMatrix();
  }
  dispose(): void { this.mixer.stopAllAction(); disposeTree(this.root); }
}

// ── prop ──────────────────────────────────────────────────────────────────────────────────────

export class PackProp {
  readonly root = new THREE.Group();
  readonly tris: number;
  constructor(gltf: GLTF, slot: PropSlot) {
    applyFixups(gltf.scene, slot.fixups);
    gltf.scene.scale.multiplyScalar(slot.scale || 1);
    gltf.scene.position.y += slot.originY || 0;
    this.root.add(gltf.scene);
    this.tris = countTris(gltf.scene);
  }
  dispose(): void { disposeTree(this.root); }
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry?.dispose(); const mat = m.material; Array.isArray(mat) ? mat.forEach((x) => x.dispose()) : mat?.dispose(); } });
}

// ── loaders (return null on any failure → procedural fallback) ──────────────────────────────────

export async function loadCharacter(data: ArrayBuffer, slot: CharacterSlot, loader?: GLTFLoader): Promise<PackCharacter | null> {
  try { return new PackCharacter(await parsePackGltf(data, slot.materials, loader), slot); } catch { return null; }
}
export async function loadWeapon(data: ArrayBuffer, slot: WeaponSlot, loader?: GLTFLoader): Promise<PackWeapon | null> {
  try { return new PackWeapon(await parsePackGltf(data, slot.materials, loader), slot); } catch { return null; }
}
export async function loadFirstPerson(data: ArrayBuffer, slot: FirstPersonSlot, loader?: GLTFLoader): Promise<PackFirstPerson | null> {
  try { return new PackFirstPerson(await parsePackGltf(data, slot.materials, loader), slot); } catch { return null; }
}
export async function loadProp(data: ArrayBuffer, slot: PropSlot, loader?: GLTFLoader): Promise<PackProp | null> {
  try { return new PackProp(await parsePackGltf(data, slot.materials, loader), slot); } catch { return null; }
}
