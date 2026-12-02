// Pack slot loader: orientation, bone/socket lookup, clip-driven character/weapon, muzzle flash,
// first-person arms, and null-on-failure fallback — all via synthetic glTFs (no asset files).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  forwardQuat, orientCharacter, findByName, PackCharacter, PackWeapon, PackFirstPerson,
  loadCharacter, loadWeapon,
} from '../../src/renderer/screens/matchday/model-pack-loader.ts';
import { validatePack } from '../../src/renderer/screens/matchday/model-packs.ts';
import { selectAnimState, type AnimInput } from '../../src/renderer/screens/matchday/models.ts';

const base: AnimInput = { tMs: 10_000, alive: true };
const st = (p: Partial<AnimInput>) => selectAnimState({ ...base, ...p });
const finite = (o: THREE.Object3D) => { o.updateMatrixWorld(true); let ok = true; o.traverse((n) => { for (const e of n.matrixWorld.elements) if (!Number.isFinite(e)) ok = false; }); return ok; };

function charGltf(opts: { clips?: string[]; bones?: string[]; height?: number } = {}) {
  const scene = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, opts.height ?? 1.8, 0.5), new THREE.MeshStandardMaterial());
  mesh.position.y = (opts.height ?? 1.8) / 2; mesh.name = 'Body';
  scene.add(mesh);
  for (const b of opts.bones ?? []) { const o = new THREE.Object3D(); o.name = b; o.position.y = 1.2; scene.add(o); }
  const animations = (opts.clips ?? []).map((n) => new THREE.AnimationClip(n, 1, [new THREE.VectorKeyframeTrack(`${mesh.uuid}.position`, [0, 1], [0, mesh.position.y, 0, 0, mesh.position.y + 0.1, 0])]));
  return { scene, animations } as unknown as import('three/examples/jsm/loaders/GLTFLoader.js').GLTF;
}

test('forwardQuat / orientCharacter: a +Z-facing model is turned to face +X and stood on y=0', () => {
  const q = forwardQuat('+z');
  const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  assert.ok(Math.abs(f.x - 1) < 1e-6 && Math.abs(f.z) < 1e-6, 'forward +Z → +X');
  const g = charGltf({ height: 3.6 });
  orientCharacter(g.scene, 0.5, '+z', 0); // 3.6 m × 0.5 = 1.8 m
  const box = new THREE.Box3().setFromObject(g.scene);
  assert.ok(Math.abs(box.max.y - box.min.y - 1.8) < 1e-3, `height ${box.max.y - box.min.y}`);
  assert.ok(Math.abs(box.min.y) < 1e-3, `feet ${box.min.y}`);
});

test('findByName matches exact and rig-prefixed suffix names', () => {
  const root = new THREE.Group();
  const a = new THREE.Object3D(); a.name = 'mixamorig:RightHand'; root.add(a);
  const b = new THREE.Object3D(); b.name = 'Head'; root.add(b);
  assert.equal(findByName(root, 'Head'), b);
  assert.equal(findByName(root, 'RightHand'), a, 'suffix after a prefix');
  assert.equal(findByName(root, 'mixamorig:RightHand'), a);
  assert.equal(findByName(root, 'Nope'), null);
  assert.equal(findByName(root, undefined), null);
});

test('PackCharacter: clips drive without NaN, weapon socket found, missing clips/bones reported', () => {
  const g = charGltf({ clips: ['Idle', 'Run', 'Fire'], bones: ['Hips', 'WeaponR'] });
  const { pack } = validatePack({ characters: { duelist: { file: 'c.glb', forwardAxis: '+z', bones: { hips: 'Hips', head: 'Head', weaponSocket: 'WeaponR' }, clips: { idle: 'Idle', run: 'Run', shoot: 'Fire', reload: 'ReloadMissing' } } } });
  const ch = new PackCharacter(g, pack.characters.duelist!);
  assert.equal(ch.hasClips, true);
  assert.ok(ch.weaponSocket && ch.weaponSocket.name === 'WeaponR');
  assert.ok(ch.missingClips.includes('reload'), 'clip mapped to a missing glTF clip is reported');
  assert.ok(ch.missingBones.some((m) => m.startsWith('head=')), 'bone mapped to a missing node is reported');
  ch.animate(st({}), 10_000);
  ch.animate(st({ moving: true, moveMode: 'run' }), 10_050);
  ch.animate(st({ shotsMs: [10_200] }), 10_200);
  assert.ok(finite(ch.root));
  assert.ok(ch.tris > 0);
  ch.dispose();
});

test('PackWeapon: tp/fp mounts, muzzle point placed, flash on shot, reload clip plays', () => {
  const scene = new THREE.Group(); const m = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.6), new THREE.MeshStandardMaterial()); scene.add(m);
  const g = { scene, animations: [new THREE.AnimationClip('Reload', 1, [new THREE.VectorKeyframeTrack(`${m.uuid}.position`, [0, 1], [0, 0, 0, 0, 0.02, 0])])] } as unknown as import('three/examples/jsm/loaders/GLTFLoader.js').GLTF;
  const { pack } = validatePack({ weapons: { rifle: { file: 'w.glb', muzzle: { pos: [0.7, 0.04, 0] }, fpSocket: { pos: [0.1, -0.1, -0.3] }, clips: { reload: 'Reload' } } } });
  const w = new PackWeapon(g, pack.weapons.rifle!);
  w.muzzle.updateMatrixWorld(true);
  assert.ok(Math.abs(w.muzzle.position.x - 0.7) < 1e-9, 'muzzle at the slot point');
  assert.ok(w.tpMount.children.length === 1 && w.fpMount.children.length === 1, 'both mounts built');
  w.update(st({ shotsMs: [10_000] }), 10_000); // flash
  w.update(st({ tMs: 10_000 + 1100 + 1400, shotsMs: [10_000] }), 10_000 + 2500); // reload window
  assert.ok(finite(w.tpMount) && finite(w.fpMount));
  w.dispose();
});

test('PackFirstPerson: camOffset / fov / weapon bone / clips', () => {
  const g = charGltf({ clips: ['Equip', 'Fire'], bones: ['Hand_R'] });
  const { pack } = validatePack({ firstPerson: { default: { file: 'fp.glb', camOffset: [0, -0.1, -0.3], fov: 66, weaponBone: 'Hand_R', clips: { equip: 'Equip', fire: 'Fire' } } } });
  const fp = new PackFirstPerson(g, pack.firstPerson.default!);
  assert.deepEqual(fp.camOffset, [0, -0.1, -0.3]); assert.equal(fp.fov, 66);
  assert.ok(fp.weaponBone && fp.weaponBone.name === 'Hand_R');
  assert.equal(fp.hasClips, true);
  fp.play('equip'); fp.update(16); assert.ok(finite(fp.root));
  fp.dispose();
});

test('PackFirstPerson.driveState wires engine events to FP clips (equip/ability/inspect), falls back to idle', () => {
  const g = charGltf({ clips: ['Idle', 'Fire', 'Reload', 'Equip', 'Inspect', 'Ability'], bones: ['Hand_R'] });
  const { pack } = validatePack({ firstPerson: { default: { file: 'fp.glb', weaponBone: 'Hand_R', clips: { idle: 'Idle', fire: 'Fire', reload: 'Reload', equip: 'Equip', inspect: 'Inspect', ability: 'Ability' } } } });
  const fp = new PackFirstPerson(g, pack.firstPerson.default!);
  // idle by default
  fp.driveState(st({ tMs: 10_000 }), 10_000); assert.equal(fp.activeClip, 'idle');
  // a shot → fire
  fp.driveState(st({ tMs: 10_050, shotsMs: [10_050] }), 10_050); assert.equal(fp.activeClip, 'fire');
  // reloading (1.1s+ after the last shot) → reload
  fp.driveState(st({ tMs: 11_300, shotsMs: [10_050] }), 11_300); assert.equal(fp.activeClip, 'reload');
  // an ability/skill use (throw) → the ability clip, once
  fp.driveState(st({ tMs: 20_000, abilityMs: [20_000] }), 20_000); assert.equal(fp.activeClip, 'ability');
  // weapon swap → equip transition, held while idle until it finishes
  fp.triggerEquip(30_000); assert.equal(fp.activeClip, 'equip');
  fp.driveState(st({ tMs: 30_000 }), 30_000); assert.equal(fp.activeClip, 'equip', 'equip holds while idle');
  // buy-phase idle → an inspect (past the transient + cooldown)
  fp.driveState(st({ tMs: 40_000 }), 40_000, { buyPhase: true }); assert.equal(fp.activeClip, 'inspect');
  assert.ok(finite(fp.root));
  fp.dispose();

  // fallback: no ability/equip/inspect clips → idle (never throws, never stuck)
  const g2 = charGltf({ clips: ['Idle', 'Fire'], bones: ['Hand_R'] });
  const { pack: p2 } = validatePack({ firstPerson: { default: { file: 'fp.glb', weaponBone: 'Hand_R', clips: { idle: 'Idle', fire: 'Fire' } } } });
  const fp2 = new PackFirstPerson(g2, p2.firstPerson.default!);
  fp2.triggerEquip(0); // no equip clip → no-op
  fp2.driveState(st({ tMs: 20_000, abilityMs: [20_000] }), 20_000); assert.equal(fp2.activeClip, 'idle', 'throw with no ability clip → idle');
  fp2.driveState(st({ tMs: 25_000 }), 25_000, { buyPhase: true }); assert.equal(fp2.activeClip, 'idle', 'buy idle with no inspect clip → idle');
  fp2.dispose();
});

// ── procedural motion retarget on clipless / idle-only models ────────────────────────────────────

/** A GLTF-like object: a +X-facing humanoid bone hierarchy + a body mesh + optional named clips. */
function humanoidGltf(clipNames: string[] = []): { gltf: import('three/examples/jsm/loaders/GLTFLoader.js').GLTF; map: Record<string, string> } {
  const scene = new THREE.Group();
  const mk = (name: string, pos: [number, number, number], parent: THREE.Object3D) => { const b = new THREE.Bone(); b.name = name; b.position.set(...pos); parent.add(b); return b; };
  const hips = mk('Hips', [0, 0.95, 0], scene);
  const spine = mk('Spine', [0, 0.18, 0], hips); const chest = mk('Chest', [0, 0.2, 0], spine);
  const neck = mk('Neck', [0, 0.16, 0], chest); mk('Head', [0, 0.12, 0], neck);
  for (const side of [-1, 1] as const) { const S = side < 0 ? 'L' : 'R';
    const sh = mk(`Shoulder_${S}`, [0, 0.12, side * 0.08], chest);
    const up = mk(`UpperArm_${S}`, [0, 0, side * 0.12], sh); const fore = mk(`ForeArm_${S}`, [0, -0.28, 0], up); mk(`Hand_${S}`, [0, -0.26, 0], fore);
    const thigh = mk(`UpLeg_${S}`, [0, -0.05, side * 0.1], hips); const calf = mk(`Leg_${S}`, [0, -0.45, 0], thigh); mk(`Foot_${S}`, [0, -0.45, 0], calf);
  }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.8, 0.3), new THREE.MeshStandardMaterial()); mesh.position.y = 0.9; mesh.name = 'Body'; scene.add(mesh);
  scene.updateMatrixWorld(true);
  const animations = clipNames.map((n) => new THREE.AnimationClip(n, 1, [new THREE.VectorKeyframeTrack(`${mesh.uuid}.position`, [0, 1], [0, 0.9, 0, 0, 0.92, 0])]));
  const map = { hips: 'Hips', spine: 'Spine', chest: 'Chest', neck: 'Neck', head: 'Head', shoulderL: 'Shoulder_L', upperArmL: 'UpperArm_L', foreArmL: 'ForeArm_L', handL: 'Hand_L', shoulderR: 'Shoulder_R', upperArmR: 'UpperArm_R', foreArmR: 'ForeArm_R', handR: 'Hand_R', thighL: 'UpLeg_L', calfL: 'Leg_L', footL: 'Foot_L', thighR: 'UpLeg_R', calfR: 'Leg_R', footR: 'Foot_R' };
  return { gltf: { scene, animations } as unknown as import('three/examples/jsm/loaders/GLTFLoader.js').GLTF, map };
}

test('PackCharacter with a humanoid map and NO clips drives walking procedurally (legs rotate, no NaN)', () => {
  const { gltf, map } = humanoidGltf([]);
  const { pack } = validatePack({ characters: { duelist: { file: 'c.glb', forwardAxis: '+x', bones: { hips: 'Hips', head: 'Head', weaponSocket: 'Hand_R' }, humanoid: map } } });
  const ch = new PackCharacter(gltf, pack.characters.duelist!);
  assert.equal(ch.hasClips, false);
  assert.equal(ch.hasRetarget, true, 'retarget active from humanoid map');
  const thigh = gltf.scene.getObjectByName('UpLeg_L')!;
  const bind = thigh.quaternion.clone();
  ch.animate(st({ moving: true, moveMode: 'walk' }), 10_000);
  ch.animate(st({ moving: true, moveMode: 'walk' }), 10_220);
  assert.ok(thigh.quaternion.angleTo(bind) > 0.05, 'leg driven procedurally without a walk clip');
  assert.ok(finite(ch.root));
  ch.dispose();
});

test('PackCharacter blends: only an idle clip present, walking still drives the legs procedurally', () => {
  const { gltf, map } = humanoidGltf(['Idle']);
  const { pack } = validatePack({ characters: { duelist: { file: 'c.glb', forwardAxis: '+x', bones: { weaponSocket: 'Hand_R' }, humanoid: map, clips: { idle: 'Idle' } } } });
  const ch = new PackCharacter(gltf, pack.characters.duelist!);
  assert.equal(ch.hasClips, true);
  assert.equal(ch.hasRetarget, true);
  const thigh = gltf.scene.getObjectByName('UpLeg_R')!;
  const bind = thigh.quaternion.clone();
  ch.animate(st({ moving: true, moveMode: 'run' }), 10_000);
  ch.animate(st({ moving: true, moveMode: 'run' }), 10_330);
  assert.ok(thigh.quaternion.angleTo(bind) > 0.05, 'procedural legs fill the missing run clip under the idle underlay');
  assert.ok(finite(ch.root));
  ch.dispose();
});

test('loaders return null on bad data (→ procedural fallback), never throw', async () => {
  const { pack } = validatePack({ characters: { r: { file: 'c.glb' } }, weapons: { rifle: { file: 'w.glb' } } });
  assert.equal(await loadCharacter(new ArrayBuffer(4), pack.characters.r!), null);
  assert.equal(await loadWeapon(new Uint8Array([1, 2, 3]).buffer, pack.weapons.rifle!), null);
});

// ── animation-library layering (FP_<Gun> / GN_<Gun> clip-only files) ──────────────────────────────
import { mapAnimClips, loadAnimationClips } from '../../src/renderer/screens/matchday/model-pack-loader.ts';

/** Clip-only library: AnimationClips targeting a node name (binds by name onto a loaded rig). */
function libClips(names: string[], boneName: string): THREE.AnimationClip[] {
  return names.map((n) => new THREE.AnimationClip(n, 1, [new THREE.VectorKeyframeTrack(`${boneName}.position`, [0, 1], [0, 0, 0, 0, 0.05, 0])]));
}

test('mapAnimClips: VALORANT-style clip names map to our slots (Fire beats FireAdd, IdleAdd → idle)', () => {
  const clips = libClips(['FP_Core_AK_S0_Fire', 'FP_Core_AK_S0_FireAdd', 'FP_Core_AK_S0_Reload', 'FP_Core_AK_S0_Equip', 'FP_Core_AK_S0_Inspect', 'FP_Core_AK_S0_IdleAdd'], 'Body');
  const m = new Map(mapAnimClips(clips, 'fp').map((x) => [x.slot, x.clip.name] as const));
  assert.equal(m.get('fire'), 'FP_Core_AK_S0_Fire', 'exact Fire preferred over FireAdd');
  assert.equal(m.get('reload'), 'FP_Core_AK_S0_Reload');
  assert.equal(m.get('equip'), 'FP_Core_AK_S0_Equip');
  assert.equal(m.get('inspect'), 'FP_Core_AK_S0_Inspect');
  assert.equal(m.get('idle'), 'FP_Core_AK_S0_IdleAdd', 'IdleAdd → idle');
  // weapon target maps fire/reload/equip
  const w = new Map(mapAnimClips(libClips(['GN_Core_AK_S0_Fire', 'GN_Core_AK_S0_Reload'], 'Body'), 'weapon').map((x) => [x.slot, x.clip.name] as const));
  assert.equal(w.get('fire'), 'GN_Core_AK_S0_Fire'); assert.equal(w.get('reload'), 'GN_Core_AK_S0_Reload');
});

test('PackFirstPerson.useAnimationClips: a clipless arms rig gets a gun’s FP motion, driven by events', () => {
  const g = charGltf({ clips: [], bones: ['Hand_R'] }); // arms with NO clips of their own
  const { pack } = validatePack({ firstPerson: { default: { file: 'fp.glb', weaponBone: 'Hand_R', clips: {} } } });
  const fp = new PackFirstPerson(g, pack.firstPerson.default!);
  assert.equal(fp.hasClips, false, 'no clips before a weapon is equipped');
  const added = fp.useAnimationClips(libClips(['FP_Core_AK_S0_Fire', 'FP_Core_AK_S0_Reload', 'FP_Core_AK_S0_Equip', 'FP_Core_AK_S0_IdleAdd', 'FP_Core_AK_S0_Inspect'], 'Body'));
  assert.ok(added.includes('fire') && added.includes('idle') && added.includes('equip'), `added ${added.join(',')}`);
  assert.equal(fp.hasClips, true);
  fp.driveState(st({ tMs: 10_000 }), 10_000); assert.equal(fp.activeClip, 'idle');
  fp.driveState(st({ tMs: 10_050, shotsMs: [10_050] }), 10_050); assert.equal(fp.activeClip, 'fire', 'a shot → the gun’s FP fire clip');
  fp.driveState(st({ tMs: 11_300, shotsMs: [10_050] }), 11_300); assert.equal(fp.activeClip, 'reload');
  // swapping to a different gun replaces the library clips (no stale fire action lingering)
  const added2 = fp.useAnimationClips(libClips(['FP_Core_Sheriff_S0_Fire', 'FP_Core_Sheriff_S0_IdleAdd'], 'Body'));
  assert.ok(added2.includes('fire') && added2.includes('idle'));
  fp.driveState(st({ tMs: 12_000, shotsMs: [12_000] }), 12_000); assert.equal(fp.activeClip, 'fire');
  assert.ok(finite(fp.root));
  fp.dispose();
});

test('PackWeapon.useAnimationClips: a clipless weapon gains fire/reload motion (mixer created on demand)', () => {
  const scene = new THREE.Group(); const m = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.6), new THREE.MeshStandardMaterial()); m.name = 'WeaponMesh'; scene.add(m);
  const g = { scene, animations: [] } as unknown as import('three/examples/jsm/loaders/GLTFLoader.js').GLTF;
  const { pack } = validatePack({ weapons: { rifle: { file: 'w.glb', muzzle: { pos: [0.7, 0, 0] }, clips: {} } } });
  const w = new PackWeapon(g, pack.weapons.rifle!);
  const added = w.useAnimationClips(libClips(['GN_Core_AK_S0_Fire', 'GN_Core_AK_S0_Reload'], 'WeaponMesh'));
  assert.ok(added.includes('fire') && added.includes('reload'), `added ${added.join(',')}`);
  w.update(st({ shotsMs: [10_000] }), 10_000);           // fire
  w.update(st({ tMs: 11_300, shotsMs: [10_000] }), 11_300); // reload window
  assert.ok(finite(w.tpMount) && finite(w.fpMount), 'drives without NaN');
  w.dispose();
});

test('loadAnimationClips returns [] on junk (never throws → procedural fallback)', async () => {
  assert.deepEqual(await loadAnimationClips(new Uint8Array([1, 2, 3]).buffer), []);
});
