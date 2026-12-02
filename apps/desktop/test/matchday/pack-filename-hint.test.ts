// File-name hints for the import wizard: the name the user gave a model ("cypher_fp.glb") picks the
// slot — agent, first-person vs full body, weapon class, or ability prop — instead of every character
// landing in the "duelist" fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hintFromFileName, keyForKind, proposeImport, type GltfSummary } from '../../src/renderer/screens/matchday/pack-import.ts';

const AG = [
  { slug: 'cypher', name: 'Cypher' }, { slug: 'kayo', name: 'KAY/O' }, { slug: 'sova', name: 'Sova' },
  { slug: 'jett', name: 'Jett' }, { slug: 'omen', name: 'Omen' }, { slug: 'killjoy', name: 'Killjoy' },
];

test('agent + cs/fp suffix', () => {
  assert.deepEqual([hintFromFileName('cypher_cs.glb', AG).kind, hintFromFileName('cypher_cs.glb', AG).key], ['character', 'cypher']);
  assert.deepEqual([hintFromFileName('cypher_fp.glb', AG).kind, hintFromFileName('cypher_fp.glb', AG).key], ['firstPerson', 'cypher']);
  assert.equal(hintFromFileName('KAYO-FirstPerson.gltf', AG).key, 'kayo');
  assert.equal(hintFromFileName('KAYO-FirstPerson.gltf', AG).kind, 'firstPerson');
  assert.equal(hintFromFileName('models/Sova Body.glb', AG).key, 'sova');
  assert.equal(hintFromFileName('JettModel.glb', AG).key, 'jett');     // joined name, no separator
  assert.equal(hintFromFileName('JettModel.glb', AG).kind, undefined); // no fp/cs mark → shape guess decides
});

test('weapon and prop names', () => {
  assert.deepEqual([hintFromFileName('vandal.glb', AG).kind, hintFromFileName('vandal.glb', AG).key], ['weapon', 'rifle']);
  assert.equal(hintFromFileName('Phantom_v2.glb', AG).key, 'carbine');
  assert.equal(hintFromFileName('omen_smoke.glb', AG).key, 'omen:smoke');
  assert.equal(hintFromFileName('spike.glb', AG).key, 'spike');
});

test('no hint → kind defaults; an agent key fits character and fp', () => {
  assert.equal(hintFromFileName('model_final.glb', AG).key, undefined);
  assert.equal(keyForKind('character', hintFromFileName('model.glb', AG)), 'duelist');
  assert.equal(keyForKind('firstPerson', hintFromFileName('killjoy.glb', AG)), 'killjoy');
  assert.equal(keyForKind('weapon', hintFromFileName('killjoy.glb', AG)), 'rifle');
});

test('proposeImport takes the hint: fp file is first-person for its agent even if shaped like a body', () => {
  const s: GltfSummary = { boneNames: [], nodeNames: [], joints: [], meshNames: [], clipNames: [], box: { min: [-0.3, 0, -0.2], max: [0.3, 1.8, 0.2] }, triangles: 1000, textures: 0, materials: 1 } as unknown as GltfSummary;
  const p = proposeImport(s, undefined, hintFromFileName('cypher_fp.glb', AG));
  assert.equal(p.kind, 'firstPerson');
  assert.equal(p.suggestedKey, 'cypher');
});
