// Import-wizard heuristics (pack-import.ts), tested against synthetic glTF JSON that mimics the common
// rig naming conventions — Mixamo (mixamorig:RightHand), Unreal mannequin (hand_r), Rigify (DEF-hand.R)
// and plain R_Hand / Hand_R — plus clip-name synonyms (fire→shoot, walk_fwd→walk, die→death). All pure,
// no three.js. The final check feeds a built pack.json back through the real validator.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBoneName, sideOf, matchBone, autoBones, autoWeaponBone,
  matchClipFrom, autoCharClips, autoWeaponClips, autoFpClips,
  guessKind, estimateScale, estimateForwardAxis, estimateMuzzle,
  summarizeGltf, gltfJsonFromBuffer, proposeImport, buildPackJson,
  type GltfSummary, type ImportEntry,
} from '../../src/renderer/screens/matchday/pack-import.ts';
import { validatePack } from '../../src/renderer/screens/matchday/model-packs.ts';

// ── tiny synthetic glTF JSON builder (bones as skin joints, a box mesh with min/max, named clips) ──
function gltf(opts: {
  bones?: string[]; meshes?: string[]; clips?: string[];
  box?: { min: [number, number, number]; max: [number, number, number] };
  skinned?: boolean;
}) {
  const bones = opts.bones ?? [];
  const box = opts.box ?? { min: [-0.3, 0, -0.2], max: [0.3, 1.8, 0.2] };
  const nodes: Array<Record<string, unknown>> = [{ name: 'Mesh0', mesh: 0 }];
  const jointIdx: number[] = [];
  for (const b of bones) { jointIdx.push(nodes.length); nodes.push({ name: b }); }
  const skins = (opts.skinned ?? bones.length > 0) && bones.length ? [{ joints: jointIdx }] : [];
  const accessors = [
    { componentType: 5126, count: 24, type: 'VEC3', min: box.min, max: box.max }, // POSITION
    { componentType: 5125, count: 36, type: 'SCALAR' },                            // indices → 12 tris
  ];
  const animations = (opts.clips ?? []).map((name) => ({ name, samplers: [], channels: [] }));
  const meshes = (opts.meshes ?? ['Mesh0']).map((name) => ({ name, primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }));
  return { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes, meshes, skins, animations, accessors };
}

// Rig-specific full-body humanoid bone sets.
const MIXAMO = ['mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Spine1', 'mixamorig:Head', 'mixamorig:RightHand', 'mixamorig:LeftHand', 'mixamorig:RightUpLeg', 'mixamorig:LeftUpLeg', 'mixamorig:RightFoot', 'mixamorig:LeftFoot', 'mixamorig:RightHandIndex1'];
const UE = ['pelvis', 'spine_01', 'spine_03', 'head', 'hand_r', 'hand_l', 'thigh_r', 'thigh_l', 'foot_r', 'foot_l', 'ik_hand_gun'];
const RIGIFY = ['DEF-hips', 'DEF-spine', 'DEF-spine.003', 'DEF-head', 'DEF-hand.R', 'DEF-hand.L', 'DEF-thigh.R', 'DEF-thigh.L', 'DEF-foot.R', 'DEF-foot.L'];
const PLAIN = ['Hips', 'Spine', 'Chest', 'Head', 'Hand_R', 'Hand_L', 'UpLeg_R', 'UpLeg_L', 'Foot_R', 'Foot_L'];

test('normalizeBoneName collapses rig prefixes and separators', () => {
  assert.equal(normalizeBoneName('mixamorig:RightHand'), 'righthand');
  assert.equal(normalizeBoneName('hand_r'), 'handr');
  assert.equal(normalizeBoneName('DEF-hand.R'), 'handr');
  assert.equal(normalizeBoneName('R_Hand'), 'rhand');
});

test('sideOf detects R/L across conventions', () => {
  for (const r of ['mixamorig:RightHand', 'hand_r', 'DEF-hand.R', 'R_Hand', 'Hand_R', 'hand.r']) assert.equal(sideOf(r), 'R', r);
  for (const l of ['mixamorig:LeftHand', 'hand_l', 'DEF-hand.L', 'L_Hand', 'Hand_L', 'hand.l']) assert.equal(sideOf(l), 'L', l);
  assert.equal(sideOf('Head'), null);
  assert.equal(sideOf('Spine'), null);
});

test('matchBone finds hands/head/hips/spine on every rig, with the right side', () => {
  for (const [label, bones] of [['mixamo', MIXAMO], ['ue', UE], ['rigify', RIGIFY], ['plain', PLAIN]] as const) {
    assert.equal(sideOf(matchBone('handR', bones).name!), 'R', `${label} handR`);
    assert.equal(sideOf(matchBone('handL', bones).name!), 'L', `${label} handL`);
    assert.ok(/head/i.test(matchBone('head', bones).name!), `${label} head`);
    assert.ok(/hip|pelvis/i.test(matchBone('hips', bones).name!), `${label} hips`);
    assert.ok(/spine|chest/i.test(matchBone('spine', bones).name!), `${label} spine`);
    // a finger is never mistaken for the hand
    assert.ok(!/index|finger/i.test(matchBone('handR', bones).name!), `${label} handR not a finger`);
  }
});

test('autoBones maps the core slots and derives a weapon socket from the right hand', () => {
  for (const bones of [MIXAMO, UE, RIGIFY, PLAIN]) {
    const { bones: m, conf } = autoBones(bones);
    assert.ok(m.handR && m.handL && m.head && m.hips && m.spine);
    assert.ok(m.weaponSocket, 'weapon socket present (explicit or from right hand)');
    for (const k of Object.keys(conf) as (keyof typeof conf)[]) assert.ok((conf[k] ?? 0) > 0 && (conf[k] ?? 0) <= 1);
  }
  // UE has an explicit ik_hand_gun → preferred as the socket
  assert.equal(autoBones(UE).bones.weaponSocket, 'ik_hand_gun');
});

test('matchClipFrom + autoCharClips map synonyms (fire→shoot, walk_fwd→walk, die→death, sprint→run)', () => {
  const names = ['Idle', 'Walk_Fwd', 'Sprint', 'Crouch_Idle', 'ADS', 'Fire', 'Reload', 'Spike_Plant', 'Defuse', 'Grenade_Throw', 'Die'];
  const { clips } = autoCharClips(names);
  assert.equal(clips.idle, 'Idle');
  assert.equal(clips.walk, 'Walk_Fwd');
  assert.equal(clips.run, 'Sprint');
  assert.equal(clips.crouch, 'Crouch_Idle');
  assert.equal(clips.aim, 'ADS');
  assert.equal(clips.shoot, 'Fire');       // fire → shoot
  assert.equal(clips.reload, 'Reload');
  assert.equal(clips.plant, 'Spike_Plant');
  assert.equal(clips.defuse, 'Defuse');
  assert.equal(clips.throw, 'Grenade_Throw');
  assert.equal(clips.death, 'Die');         // die → death
  // weapon clips: fire/reload synonyms
  const w = autoWeaponClips(['Shoot', 'Reload', 'Equip']).clips;
  assert.equal(w.fire, 'Shoot'); assert.equal(w.reload, 'Reload'); assert.equal(w.equip, 'Equip');
  // fp clips
  const fp = autoFpClips(['Draw', 'Idle', 'Fire', 'Reload', 'Inspect']).clips;
  assert.equal(fp.equip, 'Draw'); assert.equal(fp.inspect, 'Inspect'); assert.equal(fp.fire, 'Fire');
});

test('guessKind: full-body character vs first-person arms vs weapon vs prop', () => {
  const character = summarizeGltf(gltf({ bones: MIXAMO, box: { min: [-0.3, 0, -0.2], max: [0.3, 1.8, 0.2] } }));
  assert.equal(guessKind(character).kind, 'character');

  const fpArms = summarizeGltf(gltf({ bones: ['Root', 'Shoulder_R', 'UpperArm_R', 'Hand_R', 'Shoulder_L', 'Hand_L'], meshes: ['Arms'], clips: ['Idle', 'Fire', 'Inspect'], box: { min: [-0.3, -0.3, -0.5], max: [0.3, 0.1, 0.1] } }));
  assert.equal(guessKind(fpArms).kind, 'firstPerson');

  const weapon = summarizeGltf(gltf({ bones: [], meshes: ['Vandal_Body', 'Magazine'], box: { min: [-0.05, -0.1, -0.5], max: [0.05, 0.1, 0.4] } }));
  assert.equal(guessKind(weapon).kind, 'weapon');

  const prop = summarizeGltf(gltf({ bones: [], meshes: ['Smoke_Orb'], box: { min: [-0.3, -0.3, -0.3], max: [0.3, 0.3, 0.3] } }));
  assert.equal(guessKind(prop).kind, 'prop');
});

test('estimateScale brings a 1.8 m target; forward axis is the shallower horizontal; muzzle at the long end', () => {
  assert.equal(estimateScale({ min: [0, 0, 0], max: [1, 1.8, 1] }), 1);           // already 1.8
  assert.equal(estimateScale({ min: [0, 0, 0], max: [1, 180, 1] }), 0.01);        // cm → m
  assert.equal(estimateForwardAxis({ min: [-0.3, 0, -0.15], max: [0.3, 1.8, 0.15] }), '+z'); // dz<dx
  const mz = estimateMuzzle({ min: [-0.05, -0.1, -0.1], max: [0.05, 0.1, 0.6] });  // z longest
  assert.deepEqual(mz, [0, 0, 0.6]);
});

test('gltfJsonFromBuffer parses .gltf JSON and a minimal .glb container', () => {
  const json = gltf({ bones: UE });
  const text = JSON.stringify(json);
  const fromJson = gltfJsonFromBuffer(new TextEncoder().encode(text).buffer);
  assert.ok(fromJson && (fromJson as { nodes?: unknown[] }).nodes);

  // build a tiny glb: header + JSON chunk (pad to 4)
  const enc = new TextEncoder().encode(text);
  const pad = (4 - (enc.length % 4)) % 4;
  const jsonLen = enc.length + pad;
  const total = 12 + 8 + jsonLen;
  const ab = new ArrayBuffer(total); const dv = new DataView(ab); const u8 = new Uint8Array(ab);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true); dv.setUint32(16, 0x4e4f534a, true);
  u8.set(enc, 20); for (let i = 0; i < pad; i++) u8[20 + enc.length + i] = 0x20;
  const fromGlb = gltfJsonFromBuffer(ab);
  assert.ok(fromGlb && (fromGlb as { nodes?: unknown[] }).nodes, 'glb JSON chunk parsed');
  assert.equal((summarizeGltf(fromGlb).boneNames).length, UE.length);
});

test('summarizeGltf counts tris and bones and unions the bounding box', () => {
  const s = summarizeGltf(gltf({ bones: MIXAMO, box: { min: [-1, 0, -1], max: [1, 2, 1] } }));
  assert.equal(s.tris, 12);
  assert.equal(s.boneNames.length, MIXAMO.length);
  assert.deepEqual(s.box, { min: [-1, 0, -1], max: [1, 2, 1] });
  // junk never throws
  assert.deepEqual(summarizeGltf(null).boneNames, []);
  assert.equal(gltfJsonFromBuffer(new Uint8Array([1, 2, 3]).buffer), null);
});

test('proposeImport → buildPackJson produces a pack.json the real validator accepts (character + fp + weapon + per-agent prop)', () => {
  const charSummary = summarizeGltf(gltf({ bones: MIXAMO, clips: ['Idle', 'Walk', 'Run', 'ADS', 'Fire', 'Reload', 'Die'], box: { min: [-0.3, 0, -0.2], max: [0.3, 175, 0.2] } }));
  const charProp = proposeImport(charSummary);
  assert.equal(charProp.kind, 'character');
  assert.ok(charProp.scale !== 1, 'scaled from cm');
  assert.ok(charProp.bones.handR && charProp.clips.shoot === 'Fire');

  const entries: ImportEntry[] = [
    { kind: 'character', key: 'jett', file: 'imported/jett.glb', scale: charProp.scale, forwardAxis: charProp.forwardAxis, originY: charProp.originY, bones: charProp.bones, clips: charProp.clips },
    { kind: 'firstPerson', key: 'jett', file: 'imported/jett-arms.glb', scale: 1, forwardAxis: '+z', originY: 0, bones: {}, weaponBone: 'Hand_R', camOffset: [0, -0.1, -0.3], fov: 70, clips: { idle: 'Idle', fire: 'Fire' } },
    { kind: 'weapon', key: 'rifle', file: 'imported/vandal.glb', scale: 1, forwardAxis: '+z', originY: 0, bones: {}, clips: { fire: 'Shoot' }, muzzle: [0, 0, 0.6] },
    { kind: 'prop', key: 'jett:smoke', file: 'imported/updraft.glb', scale: 1, forwardAxis: '+z', originY: 0, bones: {}, clips: {} },
  ];
  const json = buildPackJson({ name: 'old', characters: { omen: { file: 'o.glb' } } }, entries, { name: '내 팩', author: 'me' });
  const { pack, issues } = validatePack(json);
  assert.equal(issues.filter((i) => i.fatal).length, 0, JSON.stringify(issues));
  assert.ok(pack.characters.jett && pack.characters.omen, 'added jett, kept omen');
  assert.equal(pack.firstPerson.jett!.weaponBone, 'Hand_R');
  assert.equal(pack.weapons.rifle!.file, 'imported/vandal.glb');
  assert.ok(pack.props['jett:smoke'], 'per-agent prop key accepted');
});
