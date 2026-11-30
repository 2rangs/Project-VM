// End-to-end parse of the real synthetic glTF fixtures (test/fixtures/pack/) through the actual
// GLTFLoader path, exercising the pack loader as the renderer would. GLTFLoader uses a couple of
// browser globals under node; we polyfill the minimal one so the real parse runs headless.
(globalThis as unknown as { ProgressEvent?: unknown }).ProgressEvent ??= class { };
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { loadCharacter, loadWeapon, loadFirstPerson, parseGltf, instanceCharacter, PackCharacter, PackWeapon, PackFirstPerson } from '../../src/renderer/screens/matchday/model-pack-loader.ts';
import { validatePack } from '../../src/renderer/screens/matchday/model-packs.ts';
import { selectAnimState, type AnimInput } from '../../src/renderer/screens/matchday/models.ts';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'pack');
const readBuf = async (f: string) => { const b = await readFile(path.join(dir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const base: AnimInput = { tMs: 10_000, alive: true };
const st = (p: Partial<AnimInput>) => selectAnimState({ ...base, ...p });
const finite = (o: THREE.Object3D) => { o.updateMatrixWorld(true); let ok = true; o.traverse((n) => { for (const e of n.matrixWorld.elements) if (!Number.isFinite(e)) ok = false; }); return ok; };

test('the committed pack.json fixture validates with no fatal issues', async () => {
  const pack = JSON.parse(Buffer.from(await readBuf('pack.json')).toString('utf8'));
  const { issues } = validatePack(pack);
  assert.equal(issues.filter((i) => i.fatal).length, 0);
});

test('loadCharacter parses the real synthetic glTF: clips, weapon socket, clip-driven animate', async () => {
  const pack = validatePack(JSON.parse(Buffer.from(await readBuf('pack.json')).toString('utf8'))).pack;
  const ch = await loadCharacter(await readBuf('synthetic-char.gltf'), pack.characters.duelist!);
  assert.ok(ch instanceof PackCharacter, 'loaded');
  assert.equal(ch!.hasClips, true);
  assert.ok(ch!.weaponSocket && ch!.weaponSocket.name === 'WeaponR', 'weapon socket found');
  assert.ok(ch!.tris > 0);
  // drive a few states (idle→run→shoot) through the real mixer
  ch!.animate(st({}), 10_000);
  ch!.animate(st({ moving: true, moveMode: 'run' }), 10_050);
  ch!.animate(st({ shotsMs: [10_200] }), 10_200);
  assert.ok(finite(ch!.root));
  ch!.dispose();
});

test('instanceCharacter: one parse, SkeletonUtils-cloned per figure, independent instances', async () => {
  const pack = validatePack(JSON.parse(Buffer.from(await readBuf('pack.json')).toString('utf8'))).pack;
  const source = await parseGltf(await readBuf('synthetic-char.gltf'));
  const a = instanceCharacter(source, pack.characters.duelist!);
  const b = instanceCharacter(source, pack.characters.duelist!);
  assert.notEqual(a.root, b.root, 'separate roots');
  assert.ok(a.weaponSocket && b.weaponSocket && a.weaponSocket !== b.weaponSocket, 'separate cloned sockets');
  // animating one does not throw / affect the other; both finite
  a.animate(st({ moving: true, moveMode: 'run' }), 10_050);
  b.animate(st({}), 10_050);
  assert.ok(finite(a.root) && finite(b.root));
  a.dispose(); b.dispose();
});

test('loadFirstPerson parses the real synthetic arms: clips, weapon bone, driveState + attachWeapon', async () => {
  const pack = validatePack(JSON.parse(Buffer.from(await readBuf('pack.json')).toString('utf8'))).pack;
  const fp = await loadFirstPerson(await readBuf('synthetic-fp.gltf'), pack.firstPerson.default!);
  assert.ok(fp instanceof PackFirstPerson);
  assert.equal(fp!.hasClips, true);
  assert.ok(fp!.weaponBone && fp!.weaponBone.name === 'Hand_R');
  fp!.driveState(st({}), 10_000);
  fp!.driveState(st({ shotsMs: [10_050] }), 10_050);  // fire
  const gun = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.4));
  fp!.attachWeapon(gun);
  assert.ok(fp!.weaponBone!.children.includes(gun), 'weapon hung on the bone');
  fp!.attachWeapon(null);
  assert.ok(!fp!.weaponBone!.children.includes(gun), 'weapon removed');
  assert.ok(finite(fp!.root));
  fp!.dispose();
});

test('loadWeapon parses the real synthetic glTF: muzzle point + fire/reload, mounts build', async () => {
  const pack = validatePack(JSON.parse(Buffer.from(await readBuf('pack.json')).toString('utf8'))).pack;
  const w = await loadWeapon(await readBuf('synthetic-weapon.gltf'), pack.weapons.rifle!);
  assert.ok(w instanceof PackWeapon, 'loaded');
  assert.ok(Math.abs(w!.muzzle.position.x - 0.3) < 1e-9);
  assert.ok(w!.tpMount.children.length === 1 && w!.fpMount.children.length === 1);
  w!.update(st({ shotsMs: [10_000] }), 10_000);
  w!.update(st({ tMs: 10_000 + 1500, shotsMs: [10_000] }), 11_500);
  assert.ok(finite(w!.tpMount));
  w!.dispose();
});
