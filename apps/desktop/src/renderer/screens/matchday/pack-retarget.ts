// Procedural motion retarget: drive a user model that has NO (or few) animation clips with the same
// procedural motion the original operators use (models.ts: poseOperator / selectAnimState), mapped onto
// the model's own humanoid skeleton. This lets a player drop in a bare rigged GLB (idle, or nothing) and
// still see it walk / run / aim / shoot / reload / plant / defuse / throw / die — no Blender, no Mixamo.
//
// How it works (content-neutral, rig-agnostic):
//  - A hidden REFERENCE operator (the 13-bone procedural rig) is posed every frame by the existing
//    poseOperator. Because the operator's rest pose has zero bone rotations and faces +X, each posed
//    bone's world quaternion IS its anatomical rotation delta in the character frame (+X forward, +Y up).
//  - For each mapped target bone we captured its BIND world quaternion (relative to the character root).
//    We set the target bone's world orientation to (operatorDelta · bindWorld) and convert back to a
//    local rotation. The target limb therefore rotates by the same world-space amount about its own
//    joint, whatever axis its bone happens to point down — so Mixamo, UE, Rigify and plain rigs all work
//    without per-rig axis tables. Hip height scales the vertical bob so tall/short rigs bob in proportion.
//  - Upper body (spine/arms/head) and lower body (hips/legs) are driven independently, so a clip that
//    exists for one region (e.g. a walk cycle) can play while the other is filled procedurally (aim while
//    walking). The weapon rides the hand/socket bone, so it stays in hand and its muzzle flash/recoil
//    (PackWeapon) stay synced to the same AnimState the engine already drives.
//
// PURE of fs/DOM; depends only on three.js + models.ts, so it is unit-testable with synthetic rigs.

import * as THREE from 'three';
import { BONE, buildOperator, poseOperator, type Operator, type AnimState, type AnimInput } from './models.ts';
import type { HumanoidBone, CharClip } from './model-packs.ts';

export type Region = 'lower' | 'upper';

/** Which reference-operator bone drives each humanoid role, and which body region it belongs to. Roles
 *  left out (shoulders, hands, feet, chest when spine exists) simply ride their parent — the weapon and
 *  the hands follow the forearm, feet follow the calf. */
interface SrcMap { readonly op: number; readonly region: Region }
const SRC: Partial<Record<HumanoidBone, SrcMap>> = {
  hips: { op: BONE.hips, region: 'lower' },
  spine: { op: BONE.spine, region: 'upper' },
  chest: { op: BONE.spine, region: 'upper' },      // only bends if 'spine' is absent; otherwise rides rigidly
  neck: { op: BONE.head, region: 'upper' },
  head: { op: BONE.head, region: 'upper' },
  upperArmL: { op: BONE.upperArmL, region: 'upper' },
  foreArmL: { op: BONE.foreArmL, region: 'upper' },
  upperArmR: { op: BONE.upperArmR, region: 'upper' },
  foreArmR: { op: BONE.foreArmR, region: 'upper' },
  thighL: { op: BONE.thighL, region: 'lower' },
  calfL: { op: BONE.shinL, region: 'lower' },
  thighR: { op: BONE.thighR, region: 'lower' },
  calfR: { op: BONE.shinR, region: 'lower' },
};

/** Limb roles whose bind direction (bone → this child role) is aligned to the reference operator's rest
 *  direction before the motion deltas apply. The operator rests arms-down / legs-straight; a model bound
 *  in a T- or A-pose would otherwise replay every pose offset by its bind spread (arms held out sideways
 *  while "aiming"). Value: [child role on the target, operator bone, operator child bone]. */
const ALIGN_CHILD: Partial<Record<HumanoidBone, readonly [HumanoidBone, number, number]>> = {
  upperArmL: ['foreArmL', BONE.upperArmL, BONE.foreArmL], upperArmR: ['foreArmR', BONE.upperArmR, BONE.foreArmR],
  // the operator has no hand bone: its forearm continues the upper arm's rest direction
  foreArmL: ['handL', BONE.upperArmL, BONE.foreArmL], foreArmR: ['handR', BONE.upperArmR, BONE.foreArmR],
  thighL: ['calfL', BONE.thighL, BONE.shinL], thighR: ['calfR', BONE.thighR, BONE.shinR],
  calfL: ['footL', BONE.thighL, BONE.shinL], calfR: ['footR', BONE.thighR, BONE.shinR],
};

interface Driven {
  readonly role: HumanoidBone;
  readonly bone: THREE.Object3D;
  readonly src: SrcMap;
  /** Bind world quaternion in the character frame, pre-multiplied by the rest alignment (see ALIGN_CHILD):
   *  the orientation this bone has when its limb points the way the reference operator's does at rest. */
  readonly bindWorldQ: THREE.Quaternion;
  /** Bind local rotation + position (to restore a neutral pose after baking). */
  readonly bindLocalQ: THREE.Quaternion;
  readonly bindLocalPos: THREE.Vector3;
}

const _rootInv = new THREE.Quaternion();
const _pW = new THREE.Quaternion();
const _pWInv = new THREE.Quaternion();
const _desired = new THREE.Quaternion();
const _tmpM = new THREE.Matrix4();
const _tmpP = new THREE.Vector3();
const _tmpS = new THREE.Vector3();

const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Resolve a target bone by name (exact, then suffix, then sanitiser-tolerant equality — same rule as
 *  the loader's findByName; GLTFLoader drops ':'/'.' so a stored "mixamorig:Hips" matches "mixamorigHips"). */
function resolveBone(root: THREE.Object3D, name: string | undefined): THREE.Object3D | null {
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

/** World quaternion of `o` relative to `root` (strips the figure's placement so deltas stay in the
 *  character frame). Assumes matrices are already up to date for the ancestors we need. */
function worldQuatRelRoot(o: THREE.Object3D, rootWorldInv: THREE.Quaternion, out: THREE.Quaternion): THREE.Quaternion {
  o.matrixWorld.decompose(_tmpP, out, _tmpS);
  return out.premultiply(rootWorldInv);
}

/**
 * Drives one loaded humanoid model from the procedural motion system. Build it once from the model's
 * root and its humanoid bone map; call `pose(st, tMs, phase, regions)` each frame for the regions that
 * have no clip. Reuses one hidden reference operator (bones only; never rendered).
 */
export class HumanoidRetarget {
  private readonly root: THREE.Object3D;
  /** The object whose orientation IS the character frame (+X forward, +Y up) the operator's deltas are
   *  expressed in. For a model turned to face +X by a rotation on its own root (forwardAxis ≠ +x) that is
   *  the root's PARENT — using the root itself would apply the deltas in the model's native axes (a
   *  forward leg swing becoming a sideways one). */
  private readonly frame: THREE.Object3D;
  private readonly ref: Operator;
  private readonly driven: Driven[] = [];
  readonly roles: HumanoidBone[] = [];
  private readonly opHipRestY: number;
  private readonly hipBindRootY: number;

  constructor(root: THREE.Object3D, humanoid: Readonly<Partial<Record<HumanoidBone, string>>>, refRole: Parameters<typeof buildOperator>[0] = 'duelist', frame: THREE.Object3D = root) {
    this.root = root;
    this.frame = frame;
    this.ref = buildOperator(refRole, 0);            // bones-only use; its meshes are never added to a scene
    this.opHipRestY = this.ref.rest[BONE.hips]![1];

    this.frame.updateMatrixWorld(true);
    root.updateMatrixWorld(true);
    this.frame.matrixWorld.decompose(_tmpP, _rootInv, _tmpS);
    _rootInv.invert();
    const frameInv = new THREE.Matrix4().copy(this.frame.matrixWorld).invert();
    const posInFrame = (o: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(frameInv);
    let hipY = this.opHipRestY;
    for (const role of Object.keys(humanoid) as HumanoidBone[]) {
      const src = SRC[role];
      const name = humanoid[role];
      if (!src || !name) continue;
      const bone = resolveBone(root, name);
      if (!bone) continue;
      const bindWorldQ = worldQuatRelRoot(bone, _rootInv, new THREE.Quaternion());
      const al = ALIGN_CHILD[role];
      const child = al ? resolveBone(root, humanoid[al[0]]) : null;
      if (al && child) {
        const have = posInFrame(child).sub(posInFrame(bone));
        // operator bones rest unrotated and `rest` holds parent-relative offsets, so the child's rest
        // offset IS the parent limb's direction
        const r1 = this.ref.rest[al[2]]!;
        const want = new THREE.Vector3(r1[0], r1[1], r1[2]);
        if (have.lengthSq() > 1e-8 && want.lengthSq() > 1e-8) bindWorldQ.premultiply(new THREE.Quaternion().setFromUnitVectors(have.normalize(), want.normalize()));
      }
      const d: Driven = { role, bone, src, bindWorldQ, bindLocalQ: bone.quaternion.clone(), bindLocalPos: bone.position.clone() };
      this.driven.push(d);
      this.roles.push(role);
      if (role === 'hips') { _tmpP.setFromMatrixPosition(bone.matrixWorld); hipY = Math.max(0.2, _tmpP.y - this.rootY()); }
    }
    // process parents before children so each bone's parent world is already updated when we read it
    this.driven.sort((a, b) => depth(a.bone) - depth(b.bone));
    this.hipBindRootY = hipY;
  }

  private rootY(): number { _tmpP.setFromMatrixPosition(this.root.matrixWorld); return _tmpP.y; }

  /** True once at least one drivable bone resolved. */
  get active(): boolean { return this.driven.length > 0; }

  /** Set the weapon class the reference arms reach for (sidearm vs long gun changes the hold). */
  setWeapon(cls: Operator['weaponCls']): void { this.ref.weaponCls = cls; }

  /**
   * Apply the procedural pose for `st` to the mapped bones of the given regions. `tMs` is match time
   * (so it pauses with playback), `phase` desynchronises figures. Regions not listed are left untouched
   * (a clip, or bind). Death drives both regions regardless of `regions`.
   */
  pose(st: AnimState, tMs: number, phase: number, regions: { lower: boolean; upper: boolean }): void {
    if (!this.driven.length) return;
    const dead = st.name === 'dead';
    const doLower = regions.lower || dead;
    const doUpper = regions.upper || dead;
    if (!doLower && !doUpper) return;

    // 1) pose the reference operator and refresh its world matrices. We read each bone's matrixWorld,
    //    which already folds in op.root (the death topple / gaze-yaw turn). Because a world rotation
    //    shared by a parent and child cancels in the child's LOCAL, the topple lands once — at the hips
    //    (whose parent, the character root, is not driven) — toppling the whole figure about its hips.
    poseOperator(this.ref, st, tMs, phase);
    this.ref.root.updateMatrixWorld(true);

    // 2) character-frame inverse (the figure may have moved the character this frame)
    this.root.updateWorldMatrix(true, false);
    this.frame.matrixWorld.decompose(_tmpP, _rootInv, _tmpS);
    _rootInv.invert();

    const hipBob = (this.ref.hips.position.y - this.opHipRestY) * (this.hipBindRootY / this.opHipRestY);

    // 3) drive each bone (parents already done this pass)
    for (const d of this.driven) {
      if (d.src.region === 'lower' ? !doLower : !doUpper) continue;
      const opBone = this.ref.bones[d.src.op]!;
      // operator bone world quaternion == its anatomical delta (bind world is identity in the operator)
      opBone.matrixWorld.decompose(_tmpP, _desired, _tmpS);
      // desired target world = delta · bindWorld  (character frame)
      _desired.multiply(d.bindWorldQ);
      // convert to a local rotation under the parent's CURRENT world
      const parent = d.bone.parent;
      if (parent) {
        parent.updateWorldMatrix(true, false);
        worldQuatRelRoot(parent, _rootInv, _pW);
        _pWInv.copy(_pW).invert();
        d.bone.quaternion.copy(_pWInv).multiply(_desired);
      } else {
        d.bone.quaternion.copy(_desired);
      }
      // restore bind local position; nudge the hips vertically for the walk/run/death bob
      d.bone.position.copy(d.bindLocalPos);
      if (d.role === 'hips') d.bone.position.y = d.bindLocalPos.y + hipBob;
      d.bone.updateMatrix();
      d.bone.updateWorldMatrix(false, false);
    }
    this.root.updateMatrixWorld(true);
  }

  /** Restore every driven bone to its bind local pose (call after baking, before exporting the model). */
  resetBind(): void {
    for (const d of this.driven) { d.bone.quaternion.copy(d.bindLocalQ); d.bone.position.copy(d.bindLocalPos); }
    this.root.updateMatrixWorld(true);
  }

  /** The mapped target bones that carry motion (for the clip baker). */
  bakeBones(): THREE.Object3D[] { return this.driven.map((d) => d.bone); }
  /** The target hips bone (bob is baked as a position track), or null. */
  hipsBone(): THREE.Object3D | null { return this.driven.find((d) => d.role === 'hips')?.bone ?? null; }

  dispose(): void { this.ref.root.clear(); }
}

function depth(o: THREE.Object3D): number { let n = 0, p = o.parent; while (p) { n++; p = p.parent; } return n; }

// ── clip baking (sample the procedural motion into AnimationClips for export) ──────────────────────

/** One bakeable state: a clip name, how to build the AnimInput at absolute sample time `tMs` (0..duration),
 *  its duration and whether it loops cleanly (locomotion) vs plays once (actions / death). */
interface BakeState {
  readonly name: CharClip;
  readonly durationMs: number;
  readonly loop: boolean;
  readonly input: (tMs: number) => AnimInput;
}

/** The states we bake by default and the AnimInput that produces each. Periods are chosen so walk/run
 *  loop seamlessly (one stride) and actions cover their full procedural length. */
export const BAKE_STATES: readonly BakeState[] = [
  { name: 'idle', durationMs: 2000, loop: true, input: (t) => ({ tMs: t, alive: true }) },
  { name: 'walk', durationMs: 900, loop: true, input: (t) => ({ tMs: t, alive: true, moving: true, moveMode: 'walk' }) },
  { name: 'run', durationMs: 620, loop: true, input: (t) => ({ tMs: t, alive: true, moving: true, moveMode: 'run' }) },
  { name: 'crouch', durationMs: 1080, loop: true, input: (t) => ({ tMs: t, alive: true, moving: true, moveMode: 'walk', crouched: true }) },
  { name: 'aim', durationMs: 900, loop: true, input: (t) => ({ tMs: t, alive: true, shotsMs: [t + 600] }) },
  // one burst early, so the recoil + muzzle flash land inside the clip
  { name: 'shoot', durationMs: 660, loop: false, input: (t) => ({ tMs: t, alive: true, shotsMs: [40, 150, 260], weapon: 'rifle' }) },
  // last shot 1100 ms (reloadDelay) before t=0 → reloadT runs 0..1 across the window
  { name: 'reload', durationMs: 2200, loop: false, input: (t) => ({ tMs: t, alive: true, shotsMs: [-1100], weapon: 'rifle' }) },
  { name: 'plant', durationMs: 3200, loop: false, input: (t) => ({ tMs: t, alive: true, plant: { startMs: 0, endMs: 3200 } }) },
  { name: 'defuse', durationMs: 3200, loop: false, input: (t) => ({ tMs: t, alive: true, defuse: { startMs: 0, endMs: 3200 } }) },
  { name: 'throw', durationMs: 650, loop: false, input: (t) => ({ tMs: t, alive: true, abilityMs: [0] }) },
  { name: 'death', durationMs: 1000, loop: false, input: (t) => ({ tMs: t, alive: false, deathMs: 0 }) },
];

export interface BakeResult { readonly clips: THREE.AnimationClip[]; readonly states: CharClip[] }

/**
 * Sample the procedural motion for a set of states into THREE.AnimationClips on the target skeleton
 * (track names `${boneName}.quaternion` / `.position`), ready for GLTFExporter. Returns one clip per
 * state that produced motion. `selectAnimState` is imported lazily to keep this module tree-shakeable.
 */
export function bakeClips(
  retarget: HumanoidRetarget,
  select: (i: AnimInput) => AnimState,
  states: readonly BakeState[] = BAKE_STATES,
  fps = 24,
): BakeResult {
  const clips: THREE.AnimationClip[] = [];
  const done: CharClip[] = [];
  const bones = retarget.bakeBones();
  if (!bones.length) return { clips, states: done };
  const hips = retarget.hipsBone();
  for (const s of states) {
    const frames = Math.max(2, Math.round((s.durationMs / 1000) * fps) + 1);
    const times: number[] = [];
    const quat = new Map<THREE.Object3D, number[]>();
    const hipPos: number[] = [];
    for (const b of bones) quat.set(b, []);
    for (let f = 0; f < frames; f++) {
      const u = f / (frames - 1);
      const tMs = u * s.durationMs;
      times.push(tMs / 1000);
      const st = select(s.input(tMs));
      retarget.pose(st, tMs, 0, { lower: true, upper: true });
      for (const b of bones) { const q = b.quaternion; quat.get(b)!.push(q.x, q.y, q.z, q.w); }
      if (hips) hipPos.push(hips.position.x, hips.position.y, hips.position.z);
    }
    const tracks: THREE.KeyframeTrack[] = [];
    for (const b of bones) tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, quat.get(b)!));
    if (hips && hipPos.length) tracks.push(new THREE.VectorKeyframeTrack(`${hips.name}.position`, times, hipPos));
    const clip = new THREE.AnimationClip(s.name, s.durationMs / 1000, tracks);
    clips.push(clip); done.push(s.name);
  }
  return { clips, states: done };
}
