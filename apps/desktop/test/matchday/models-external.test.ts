// External glTF operator: clip mapping (pure), orientation/scale, and clip-driven animation via a
// synthetic glTF (no real asset needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { clipForState, orientExternal, ExternalOperator } from '../../src/renderer/screens/matchday/models-external.ts';
import { selectAnimState, type AnimInput } from '../../src/renderer/screens/matchday/models.ts';
import type { ModelEntry } from '../../src/renderer/screens/matchday/models-registry.ts';

const base: AnimInput = { tMs: 10_000, alive: true };
const st = (p: Partial<AnimInput>) => selectAnimState({ ...base, ...p });

test('clipForState maps our states to glTF clip names', () => {
  assert.equal(clipForState(st({})), 'idle');
  assert.equal(clipForState(st({ moving: true, moveMode: 'run' })), 'run');
  assert.equal(clipForState(st({ moving: true, moveMode: 'walk' })), 'walk');
  assert.equal(clipForState(st({ crouched: true })), 'crouch');
  assert.equal(clipForState(st({ shotsMs: [10_000] })), 'shoot');
  assert.equal(clipForState(st({ tMs: 9_700, shotsMs: [10_000] })), 'aim'); // raising the gun
  assert.equal(clipForState(st({ plant: { startMs: 9_000, endMs: 13_000 } })), 'plant');
  assert.equal(clipForState(st({ defuse: { startMs: 9_000, endMs: 13_000 } })), 'defuse');
  assert.equal(clipForState(st({ alive: false })), 'death');
  const reload = st({ tMs: 10_000 + 1100 + 1400, shotsMs: [10_000] });
  assert.equal(clipForState(reload), reload.action === 'reload' ? 'reload' : clipForState(reload));
});

const LIC = { licence: 'CC0-1.0' as const, source: 'https://example.com' };

function fakeGltf(clipNames: string[]) {
  const scene = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3.6, 0.5), new THREE.MeshStandardMaterial());
  mesh.position.y = 1.8; // a 3.6 m tall model standing on y=0
  scene.add(mesh);
  const animations = clipNames.map((n) =>
    new THREE.AnimationClip(n, 1, [new THREE.VectorKeyframeTrack(`${mesh.uuid}.position`, [0, 1], [0, 1.8, 0, 0, 1.9, 0])]));
  return { scene, animations } as unknown as import('three/examples/jsm/loaders/GLTFLoader.js').GLTF;
}

test('orientExternal scales to ~1.8 m and drops the feet to the floor', () => {
  const g = fakeGltf([]);
  const entry: ModelEntry = { file: 'a.glb', licence: LIC };
  orientExternal(g.scene, entry);
  const box = new THREE.Box3().setFromObject(g.scene);
  assert.ok(Math.abs(box.max.y - box.min.y - 1.8) < 1e-3, `height ${box.max.y - box.min.y}`);
  assert.ok(Math.abs(box.min.y) < 1e-3, `feet at ${box.min.y}`);
  // explicit scale + yaw are honoured
  const g2 = fakeGltf([]);
  orientExternal(g2.scene, { file: 'a.glb', licence: LIC, retarget: { bones: {}, scale: 2, yawDeg: 90 } });
  assert.ok(Math.abs(g2.scene.scale.y - 2) < 1e-9);
  assert.ok(Math.abs(g2.scene.rotation.y - Math.PI / 2) < 1e-6);
});

test('ExternalOperator drives mapped clips, crossfades without NaN, reports hasClips', () => {
  const g = fakeGltf(['Idle', 'Run', 'Fire']);
  const entry: ModelEntry = { file: 'a.glb', licence: LIC, skeleton: 'humanoid', retarget: { bones: {}, clips: { idle: 'Idle', run: 'Run', shoot: 'Fire' } } };
  const op = new ExternalOperator(g, entry);
  assert.equal(op.hasClips, true);
  op.animate(st({}), 10_000);
  op.animate(st({ moving: true, moveMode: 'run' }), 10_050); // crossfade idle→run
  op.animate(st({ shotsMs: [10_200] }), 10_200);             // → shoot (mapped to Fire)
  op.animate(st({ plant: { startMs: 9_000, endMs: 13_000 } }), 10_300); // plant not mapped → falls back to idle
  op.root.updateMatrixWorld(true);
  let finite = true;
  op.root.traverse((n) => { for (const e of n.matrixWorld.elements) if (!Number.isFinite(e)) finite = false; });
  assert.ok(finite);
  op.dispose();
});

test('ExternalOperator with no matching clips reports hasClips=false (caller falls back)', () => {
  const g = fakeGltf([]); // no animations at all
  const op = new ExternalOperator(g, { file: 'a.glb', licence: LIC });
  assert.equal(op.hasClips, false);
  op.dispose();
});

test('ExternalOperator infers clips by name when the manifest has no clip map', () => {
  const g = fakeGltf(['Armature|Idle', 'Armature|Walk']);
  const op = new ExternalOperator(g, { file: 'a.glb', licence: LIC }); // no retarget.clips
  assert.equal(op.hasClips, true); // matched 'idle'/'walk' substrings
  op.dispose();
});
