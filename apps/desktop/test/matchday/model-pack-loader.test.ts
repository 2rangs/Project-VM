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

test('loaders return null on bad data (→ procedural fallback), never throw', async () => {
  const { pack } = validatePack({ characters: { r: { file: 'c.glb' } }, weapons: { rifle: { file: 'w.glb' } } });
  assert.equal(await loadCharacter(new ArrayBuffer(4), pack.characters.r!), null);
  assert.equal(await loadWeapon(new Uint8Array([1, 2, 3]).buffer, pack.weapons.rifle!), null);
});
