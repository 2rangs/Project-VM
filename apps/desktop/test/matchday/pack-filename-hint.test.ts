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
  assert.deepEqual([hintFromFileName('vandal.glb', AG).kind, hintFromFileName('vandal.glb', AG).key], ['weapon', 'vandal']);
  assert.equal(hintFromFileName('Phantom_v2.glb', AG).key, 'phantom');
  assert.equal(hintFromFileName('Phantom_v2.glb', AG).skin, undefined);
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

test('weapon skins: gun name wins over agent-like words and fp marks; skin name is kept', () => {
  const r = hintFromFileName('Reaver_Vandal.glb', AG);
  assert.deepEqual([r.kind, r.key, r.skin], ['weapon', 'vandal', 'reaver']);
  const fp = hintFromFileName('prime-phantom-fp.glb', AG);
  assert.deepEqual([fp.kind, fp.key, fp.skin], ['weapon', 'phantom', 'prime']);
  const odd = hintFromFileName('SovaHunt_Operator_LOD0.glb', AG); // skin text containing an agent name
  assert.deepEqual([odd.kind, odd.key], ['weapon', 'operator']);
  assert.equal(keyForKind('weapon', r), 'vandal');
  assert.equal(keyForKind('character', r), 'duelist'); // a gun key never becomes a character slot
});

test('folder layout: valorant_models/agents/<agent>/… and weapons/<gun>/<skin>', () => {
  const a = hintFromFileName('valorant_models/agents/yoru/fp.glb', [...AG, { slug: 'yoru', name: 'Yoru' }]);
  assert.deepEqual([a.kind, a.key], ['firstPerson', 'yoru']);
  const b = hintFromFileName('valorant_models/agents/yoru/yoru_cs.glb', [...AG, { slug: 'yoru', name: 'Yoru' }]);
  assert.deepEqual([b.kind, b.key], ['character', 'yoru']);
  const c = hintFromFileName('valorant_models/agents/omen/smoke.glb', AG);
  assert.deepEqual([c.kind, c.key], ['prop', 'omen:smoke']);
  const d = hintFromFileName('valorant_models/weapons/vandal/reaver.glb', AG);
  assert.deepEqual([d.kind, d.key, d.skin], ['weapon', 'vandal', 'reaver']);
  const e = hintFromFileName('valorant_models/agents/jett/model.glb', AG);
  assert.equal(e.key, 'jett'); // no fp/cs mark → kind from the model's shape
});
