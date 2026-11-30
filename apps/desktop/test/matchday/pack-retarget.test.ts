// Procedural motion retarget (pack-retarget.ts): a model with a humanoid bone map but no clips is driven
// by the original procedural motion. We build synthetic humanoid rigs in two ways — a "straight" rig
// (bones at bind identity) and a "twisted" rig (limb bones carry a 90° bind twist about their own axis,
// standing in for rigs whose bone axes differ) — and assert the retarget swings the legs (non-zero,
// opposite L/R phase), bends knees, splits upper/lower regions, keeps the hand riding the arm, and bakes
// clips of the expected count/length with real leg motion. All in-memory (no asset files).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { HumanoidRetarget, bakeClips, BAKE_STATES } from '../../src/renderer/screens/matchday/pack-retarget.ts';
import { selectAnimState, type AnimInput } from '../../src/renderer/screens/matchday/models.ts';
import type { HumanoidBone } from '../../src/renderer/screens/matchday/model-packs.ts';

type RigNames = Record<HumanoidBone, string>;
const NAMES: RigNames = {
  hips: 'Hips', spine: 'Spine', chest: 'Chest', neck: 'Neck', head: 'Head',
  shoulderL: 'Shoulder_L', upperArmL: 'UpperArm_L', foreArmL: 'ForeArm_L', handL: 'Hand_L',
  shoulderR: 'Shoulder_R', upperArmR: 'UpperArm_R', foreArmR: 'ForeArm_R', handR: 'Hand_R',
  thighL: 'UpLeg_L', calfL: 'Leg_L', footL: 'Foot_L',
  thighR: 'UpLeg_R', calfR: 'Leg_R', footR: 'Foot_R',
};

function makeBone(name: string, pos: [number, number, number], twistY = 0): THREE.Bone {
  const b = new THREE.Bone(); b.name = name; b.position.set(...pos); if (twistY) b.rotation.y = twistY; return b;
}

/** Build a Y-up, +X-facing humanoid skeleton. `twist` rotates limb bones about their own axis so the
 *  bone frames differ from the procedural operator's (axis-independence test). Returns the root group,
 *  a role→bone lookup and the humanoid name map. */
function buildRig(twist = 0): { root: THREE.Group; bones: Record<HumanoidBone, THREE.Bone>; map: Record<HumanoidBone, string> } {
  const root = new THREE.Group(); root.name = 'Armature';
  const b = {} as Record<HumanoidBone, THREE.Bone>;
  b.hips = makeBone(NAMES.hips, [0, 0.95, 0]); root.add(b.hips);
  b.spine = makeBone(NAMES.spine, [0, 0.15, 0]); b.hips.add(b.spine);
  b.chest = makeBone(NAMES.chest, [0, 0.2, 0]); b.spine.add(b.chest);
  b.neck = makeBone(NAMES.neck, [0, 0.16, 0]); b.chest.add(b.neck);
  b.head = makeBone(NAMES.head, [0, 0.12, 0]); b.neck.add(b.head);
  for (const side of [-1, 1] as const) {
    const S = side < 0 ? 'L' : 'R';
    const sh = makeBone(NAMES[`shoulder${S}` as HumanoidBone], [0, 0.12, side * 0.08]); b.chest.add(sh); b[`shoulder${S}` as HumanoidBone] = sh;
    const up = makeBone(NAMES[`upperArm${S}` as HumanoidBone], [0, 0, side * 0.12], twist); sh.add(up); b[`upperArm${S}` as HumanoidBone] = up;
    const fore = makeBone(NAMES[`foreArm${S}` as HumanoidBone], [0, -0.28, 0], twist); up.add(fore); b[`foreArm${S}` as HumanoidBone] = fore;
    const hand = makeBone(NAMES[`hand${S}` as HumanoidBone], [0, -0.26, 0]); fore.add(hand); b[`hand${S}` as HumanoidBone] = hand;
    const thigh = makeBone(NAMES[`thigh${S}` as HumanoidBone], [0, -0.05, side * 0.1], twist); b.hips.add(thigh); b[`thigh${S}` as HumanoidBone] = thigh;
    const calf = makeBone(NAMES[`calf${S}` as HumanoidBone], [0, -0.45, 0], twist); thigh.add(calf); b[`calf${S}` as HumanoidBone] = calf;
    const foot = makeBone(NAMES[`foot${S}` as HumanoidBone], [0, -0.45, 0]); calf.add(foot); b[`foot${S}` as HumanoidBone] = foot;
  }
  root.updateMatrixWorld(true);
  return { root, bones: b, map: { ...NAMES } };
}

const st = (p: Partial<AnimInput>) => selectAnimState({ tMs: 10_000, alive: true, ...p });
/** World-space direction a bone points toward its first child (its "down the limb" axis). */
function limbDir(bone: THREE.Bone): THREE.Vector3 {
  bone.updateWorldMatrix(true, true);
  const child = bone.children[0] as THREE.Object3D;
  const a = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
  const c = new THREE.Vector3().setFromMatrixPosition(child.matrixWorld);
  return c.sub(a).normalize();
}
const finite = (o: THREE.Object3D) => { o.updateMatrixWorld(true); let ok = true; o.traverse((n) => { for (const e of n.matrixWorld.elements) if (!Number.isFinite(e)) ok = false; }); return ok; };

for (const twist of [0, Math.PI / 2]) {
  const tag = twist ? 'twisted-axis rig' : 'straight rig';

  test(`[${tag}] walk swings legs forward/back with opposite L/R phase, knees bend`, () => {
    const rig = buildRig(twist);
    const rt = new HumanoidRetarget(rig.root, rig.map);
    assert.ok(rt.active, 'retarget resolved bones');
    // a walk time where the stride is mid-swing (sin(p) != 0)
    rt.pose(st({ moving: true, moveMode: 'walk' }), 10_225, 0, { lower: true, upper: true });
    const dl = limbDir(rig.bones.thighL), dr = limbDir(rig.bones.thighR);
    assert.ok(Math.abs(dl.x) > 0.05, `left thigh swung (x=${dl.x.toFixed(3)})`);
    assert.ok(Math.abs(dr.x) > 0.05, `right thigh swung (x=${dr.x.toFixed(3)})`);
    assert.ok(Math.sign(dl.x) !== Math.sign(dr.x), `legs out of phase (L.x=${dl.x.toFixed(3)} R.x=${dr.x.toFixed(3)})`);
    // knees bend through the stride: at any instant the trailing leg's knee is clearly bent
    const kneeL = rig.bones.calfL.quaternion.angleTo(new THREE.Quaternion());
    const kneeR = rig.bones.calfR.quaternion.angleTo(new THREE.Quaternion());
    assert.ok(Math.max(kneeL, kneeR) > 0.1, `a knee is bent (L=${kneeL.toFixed(3)} R=${kneeR.toFixed(3)})`);
    assert.ok(finite(rig.root));
  });

  test(`[${tag}] idle leaves legs essentially straight, aim bends the arms`, () => {
    const rig = buildRig(twist);
    const rt = new HumanoidRetarget(rig.root, rig.map);
    rt.pose(st({}), 10_000, 0, { lower: true, upper: true });            // idle
    const idleDir = limbDir(rig.bones.thighL);
    assert.ok(Math.abs(idleDir.x) < 0.2, `idle leg near vertical (x=${idleDir.x.toFixed(3)})`);
    const armBefore = rig.bones.foreArmR.quaternion.clone();
    rt.pose(st({ shotsMs: [10_000] }), 10_000, 0, { lower: true, upper: true }); // shooting
    assert.ok(rig.bones.foreArmR.quaternion.angleTo(armBefore) > 0.05 || rig.bones.foreArmR.quaternion.angleTo(new THREE.Quaternion()) > 0.1, 'aim/shoot moved the right forearm');
  });
}

test('upper/lower regions are independent (walk legs while arms stay put, and vice-versa)', () => {
  const rig = buildRig(0);
  const rt = new HumanoidRetarget(rig.root, rig.map);
  const armBind = rig.bones.foreArmR.quaternion.clone();
  const thighBind = rig.bones.thighL.quaternion.clone();
  // lower only: legs move, arms untouched
  rt.pose(st({ moving: true, moveMode: 'run' }), 10_310, 0, { lower: true, upper: false });
  assert.ok(rig.bones.thighL.quaternion.angleTo(thighBind) > 0.05, 'legs driven');
  assert.ok(rig.bones.foreArmR.quaternion.angleTo(armBind) < 1e-6, 'arms untouched by lower-only');
  // upper only: arms move, legs return to (untouched) state
  const rig2 = buildRig(0);
  const rt2 = new HumanoidRetarget(rig2.root, rig2.map);
  const thigh2 = rig2.bones.thighL.quaternion.clone();
  rt2.pose(st({ shotsMs: [10_000] }), 10_000, 0, { lower: false, upper: true });
  assert.ok(rig2.bones.foreArmR.quaternion.angleTo(new THREE.Quaternion()) > 0.05, 'arms driven');
  assert.ok(rig2.bones.thighL.quaternion.angleTo(thigh2) < 1e-6, 'legs untouched by upper-only');
});

test('the hand rides the forearm (weapon socket stays in hand)', () => {
  const rig = buildRig(0);
  const rt = new HumanoidRetarget(rig.root, rig.map);
  rig.root.updateMatrixWorld(true);
  const handBind = new THREE.Vector3().setFromMatrixPosition(rig.bones.handR.matrixWorld);
  rt.pose(st({ shotsMs: [10_000] }), 10_000, 0, { lower: false, upper: true });
  rig.root.updateMatrixWorld(true);
  const handNow = new THREE.Vector3().setFromMatrixPosition(rig.bones.handR.matrixWorld);
  assert.ok(handNow.distanceTo(handBind) > 0.02, 'hand followed the arm into the aim pose');
});

test('death topples the figure (hips reorient substantially)', () => {
  const rig = buildRig(0);
  const rt = new HumanoidRetarget(rig.root, rig.map);
  rt.pose(selectAnimState({ tMs: 2000, alive: false, deathMs: 0 }), 2000, 0, { lower: false, upper: false });
  assert.ok(rig.bones.hips.quaternion.angleTo(new THREE.Quaternion()) > 0.5, 'hips toppled on death even with regions off');
  assert.ok(finite(rig.root));
});

test('bakeClips emits one clip per state with the right names and durations, and real leg motion', () => {
  const rig = buildRig(0);
  const rt = new HumanoidRetarget(rig.root, rig.map);
  const res = bakeClips(rt, selectAnimState, BAKE_STATES, 24);
  assert.equal(res.clips.length, BAKE_STATES.length, 'a clip per baked state');
  for (const s of BAKE_STATES) {
    const clip = res.clips.find((c) => c.name === s.name)!;
    assert.ok(clip, `clip ${s.name} present`);
    assert.ok(Math.abs(clip.duration - s.durationMs / 1000) < 1e-6, `clip ${s.name} duration`);
    assert.ok(clip.tracks.length > 0, `clip ${s.name} has tracks`);
  }
  // the walk clip must actually rotate a thigh, and L/R differ (opposite phase baked in)
  const walk = res.clips.find((c) => c.name === 'walk')!;
  const trackL = walk.tracks.find((t) => t.name.startsWith(`${NAMES.thighL}.`) && t.name.endsWith('.quaternion'))!;
  const trackR = walk.tracks.find((t) => t.name.startsWith(`${NAMES.thighR}.`) && t.name.endsWith('.quaternion'))!;
  assert.ok(trackL && trackR, 'thigh quaternion tracks baked');
  const varies = (vals: ArrayLike<number>) => { let min = Infinity, max = -Infinity; for (let i = 0; i < vals.length; i++) { min = Math.min(min, vals[i]!); max = Math.max(max, vals[i]!); } return max - min; };
  assert.ok(varies(trackL.values) > 0.02, 'left thigh animates across the walk clip');
  // the two thigh tracks are not identical (out of phase)
  let differ = false;
  for (let i = 0; i < Math.min(trackL.values.length, trackR.values.length); i++) if (Math.abs(trackL.values[i]! - trackR.values[i]!) > 0.02) { differ = true; break; }
  assert.ok(differ, 'left and right thigh tracks differ (opposite phase)');
  // hips position track exists (bob)
  assert.ok(walk.tracks.some((t) => t.name === `${NAMES.hips}.position`), 'hips position (bob) baked');
});

test('a partial map (legs only) still drives and never NaNs', () => {
  const rig = buildRig(0);
  const partial = { hips: NAMES.hips, thighL: NAMES.thighL, calfL: NAMES.calfL, thighR: NAMES.thighR, calfR: NAMES.calfR };
  const rt = new HumanoidRetarget(rig.root, partial);
  assert.ok(rt.active);
  rt.pose(st({ moving: true, moveMode: 'run' }), 10_200, 0, { lower: true, upper: true });
  assert.ok(finite(rig.root));
});
