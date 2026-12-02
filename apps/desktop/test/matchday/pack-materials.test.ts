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

// ── sidecar extras: out-of-folder textures, assembled parts, per-weapon hold, action timing ─────────
import { sidecarTextureRefs, normalizeRelPath, sidecarFixups, cleanFixups, sidecarHeld, sidecarTiming, clipTimeScales } from '../../src/renderer/screens/matchday/pack-materials.ts';
import { characterFor, firstPersonFor, propFor, weaponIdOf, fpAnimFor } from '../../src/renderer/screens/matchday/model-packs.ts';

const GUN_SIDECAR = {
  materials: [
    { Name: 'Body_MI', Type: 'PBR', DF: 'standard/textures/df.png', NM: 'standard/textures/nm.png' },
    { Name: 'Sight_MI', Type: 'PBR', DF: '../attachments/sight/sight_df.png' },
    { Name: 'Helper', Type: 'Disabled' },
  ],
  settings: { FOV: 22.5, FireRate: 9.75, ReloadLength: 2.5, EquipLength: 1 },
  constraints: [{ Type: 'ObjectToBone', Bone: 'Magazine', TargetObject: 'Gun_ao', SourceObject: 'Mag_mo', Offset: { X: 0, Y: 0.01, Z: 0 }, Rotation: { X: 90, Y: 0, Z: 0 } }],
  // another model's materials listed inside (every gun an arms rig can hold) must not be read as ours
  held: { items: { other: { bone: 'R_WeaponMaster', rotation: [0, 90, -90], materials: [{ Name: 'Other_MI', DF: '../../weapons/other/df.png' }] } } },
};

test('sidecar texture refs: only this model\'s materials, written paths kept (incl. climbing out of the folder)', () => {
  const refs = sidecarTextureRefs(GUN_SIDECAR, ['Body_MI', 'Sight_MI']);
  assert.deepEqual(refs.sort(), ['../attachments/sight/sight_df.png', 'standard/textures/df.png', 'standard/textures/nm.png']);
  assert.equal(normalizeRelPath('dump/weapons/gun/../attachments/sight/./sight_df.png'), 'dump/weapons/attachments/sight/sight_df.png');
  assert.equal(normalizeRelPath('../../x.png'), 'x.png', 'never escapes the dropped tree');
});

test('sidecar fixups: object-to-bone parts and disabled helper materials (top level only), round-tripped', () => {
  const f = sidecarFixups(GUN_SIDECAR);
  assert.deepEqual(f.attach, [{ object: 'Mag_mo', bone: 'Magazine', target: 'Gun_ao', pos: [0, 0.01, 0], rotDeg: [90, 0, 0] }]);
  assert.deepEqual(f.hideMaterials, ['Helper']);
  assert.deepEqual(cleanFixups(JSON.parse(JSON.stringify(f))), f);
  assert.equal(cleanFixups({ attach: [{ object: 'x' }], hideMaterials: [3] }), undefined, 'malformed entries dropped');
  const { pack } = validatePack({ weapons: { vandal: { file: 'g.glb', fixups: f, timing: { equipS: 1, reloadS: 2.5, fireRate: 9.75 } } } });
  assert.deepEqual(pack.weapons.vandal!.fixups, f);
  assert.deepEqual(pack.weapons.vandal!.timing, { equipS: 1, reloadS: 2.5, fireRate: 9.75 });
});

test('per-weapon hold and timing come from the sidecar; playback is fitted to the real action length', () => {
  assert.deepEqual(sidecarHeld(GUN_SIDECAR), { other: { bone: 'R_WeaponMaster', rotDeg: [0, 90, -90] } });
  assert.deepEqual(sidecarTiming(GUN_SIDECAR), { equipS: 1, reloadS: 2.5, fireRate: 9.75 });
  assert.equal(sidecarTiming({ settings: { FOV: 45 } }), undefined);
  // dumped clips run several times longer than the action: equip/reload fit their own length, the rest follow
  const s = clipTimeScales({ equip: 2.92, reload: 7.33, fire: 0.63, idle: 0.04 }, { equipS: 1, reloadS: 2.5 });
  assert.ok(Math.abs(s.equip! - 2.92) < 1e-9 && Math.abs(s.reload! - 2.932) < 1e-9);
  assert.equal(s.fire, s.reload); assert.equal(s.idle, s.reload);
  assert.deepEqual(clipTimeScales({ equip: 1, fire: 0.5 }, undefined), { equip: 1, fire: 1 }, 'unknown timing → as authored');
  assert.equal(clipTimeScales({ equip: 0.4 }, { equipS: 1 }).equip, 1, 'never slower than authored');
});

test('pack lookups: comp slug vs pack agent id punctuation, and the exact gun by id', () => {
  const { pack } = validatePack({
    characters: { 'kay-o': { file: 'k.glb' }, duelist: { file: 'd.glb' } },
    firstPerson: { 'kay-o': { file: 'kfp.glb' }, omen: { file: 'ofp.glb' } },
    props: { 'kay-o:flash': { file: 'f.glb' }, flash: { file: 'generic.glb' } },
    weapons: { classic: { file: 'c.glb' }, ghost: { file: 'g.glb' } },
    animations: { fp: { classic: 'FP_Classic.glb', ghost: 'FP_Ghost.glb', melee: 'FP_Melee.glb' } },
  });
  assert.equal(characterFor(pack, 'kayo', 'initiator')!.file, 'k.glb', '"kayo" finds "kay-o"');
  assert.equal(firstPersonFor(pack, 'kayo')!.file, 'kfp.glb', 'not the first/default arms');
  assert.equal(propFor(pack, 'flash', 'kayo')!.file, 'f.glb');
  assert.equal(propFor(pack, 'flash', 'jett')!.file, 'generic.glb');
  assert.equal(weaponIdOf('Ghost'), 'ghost'); assert.equal(weaponIdOf('Vandal'), 'vandal'); assert.equal(weaponIdOf(null), undefined); assert.equal(weaponIdOf('Laser'), undefined);
  assert.equal(weaponFor(pack, weaponIdOf('Ghost'), 'pistol')!.file, 'g.glb', 'the bought gun, not the first of its class');
  assert.equal(fpAnimFor(pack, 'ghost', 'pistol'), 'FP_Ghost.glb');
  assert.equal(fpAnimFor(pack, 'melee', 'rifle'), 'FP_Melee.glb', 'the knife has its own motion');
});
