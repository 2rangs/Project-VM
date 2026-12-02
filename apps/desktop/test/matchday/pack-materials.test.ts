// Sidecar materials (pack-materials.ts): a model exported as <name>.glb + <name>.materials.json +
// textures/ gets each texture bound to its material, whatever the sidecar's schema looks like.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMaterialTable, roleOf, matchName, cleanMaterialTable } from '../../src/renderer/screens/matchday/pack-materials.ts';
import { validatePack, weaponFor } from '../../src/renderer/screens/matchday/model-packs.ts';

const TEX = ['imported/m/textures/T_Body_D.png', 'imported/m/textures/T_Body_N.png', 'imported/m/textures/T_Body_MRA.png', 'imported/m/textures/T_Hair_BC.png'];

test('roles from keys and suffixes', () => {
  assert.equal(roleOf('Diffuse'), 'map');
  assert.equal(roleOf('BaseColor'), 'map');
  assert.equal(roleOf('T_Body_N'), 'normalMap');
  assert.equal(roleOf('T_Body_MRA'), 'ormMap');
  assert.equal(roleOf('Roughness'), 'roughnessMap');
  assert.equal(roleOf('T_Arms_D'), 'map'); // "arms" is a body part, not a packed map
});

test('object-of-materials schema with engine paths', () => {
  const side = { M_Body: { Textures: { Diffuse: '/Game/Char/T_Body_D.T_Body_D', Normal: '/Game/Char/T_Body_N' } }, MI_Hair: { Textures: { BaseColor: 'T_Hair_BC' } } };
  const t = buildMaterialTable(side, TEX, ['M_Body', 'MI_Hair']);
  assert.equal(t.M_Body?.map, TEX[0]);
  assert.equal(t.M_Body?.normalMap, TEX[1]);
  assert.equal(t.MI_Hair?.map, TEX[3]);
});

test('array schema with a name field; unreferenced texture matched by material name', () => {
  const side = { materials: [{ name: 'Body', params: [{ key: 'albedo', value: 'textures/T_Body_D.png' }] }] };
  const t = buildMaterialTable(side, TEX, ['Body', 'Hair']);
  assert.equal(t.Body?.map, TEX[0]);
  assert.equal(t.Body?.ormMap, TEX[2]);   // T_Body_MRA not in the JSON → bound to "Body" by name
  assert.equal(t.Hair?.map, TEX[3]);
});

test('no sidecar, one material → all textures on it; name matching across prefixes', () => {
  const t = buildMaterialTable(null, TEX.slice(0, 2), ['Material.001']);
  assert.equal(t['Material.001']?.map, TEX[0]);
  assert.equal(t['Material.001']?.normalMap, TEX[1]);
  assert.equal(matchName('MI_Body_Inst', ['M_Body']), 'M_Body');
});

test('pack.json keeps a clean materials table; gun-keyed weapon slot serves its class', () => {
  const r = validatePack({ name: 'x', version: 1, characters: {}, firstPerson: {}, props: {},
    weapons: { vandal: { file: 'imported/v/v.glb', materials: { Gun: { map: 'imported/v/textures/a.png', normalMap: '../evil.png', bogus: 'x.png' } } } } });
  assert.deepEqual(r.pack.weapons.vandal?.materials, { Gun: { map: 'imported/v/textures/a.png' } });
  assert.equal(weaponFor(r.pack, undefined, 'rifle')?.file, 'imported/v/v.glb');
  assert.equal(weaponFor(r.pack, undefined, 'carbine'), null);
  assert.equal(cleanMaterialTable([1, 2]), undefined);
});

test('<part>_<role> layout: prefixed groups by part name, unprefixed set on the remaining materials', () => {
  const T = ['df', 'nm', 'orm', 'em', 'hair_df', 'hair_nm', 'mask_df', 'outfit_mrae', 'eye_df'].map((n) => `imported/a/textures/${n}.png`);
  const t = buildMaterialTable(null, T, ['MI_Agent_Body', 'MI_Agent_Hair', 'MI_Agent_Mask', 'MI_Agent_Eye']);
  assert.equal(t.MI_Agent_Body?.map, T[0]);
  assert.equal(t.MI_Agent_Body?.normalMap, T[1]);
  assert.equal(t.MI_Agent_Body?.ormMap, T[2]);
  assert.equal(t.MI_Agent_Body?.emissiveMap, T[3]);
  assert.equal(t.MI_Agent_Hair?.map, T[4]);
  assert.equal(t.MI_Agent_Hair?.normalMap, T[5]);
  assert.equal(t.MI_Agent_Mask?.map, T[6]);
  assert.equal(t.MI_Agent_Eye?.map, T[8]);          // shared eye texture by part name
  assert.equal(t.MI_Agent_Eye?.normalMap, undefined); // eyes do not get the body set
  assert.equal(roleOf('outfit_mrae'), 'roughnessMap');
});
