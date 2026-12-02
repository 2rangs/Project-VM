// Import-wizard heuristics (pack-import.ts), tested against synthetic glTF JSON that mimics the common
// rig naming conventions — Mixamo (mixamorig:RightHand), Unreal mannequin (hand_r), Rigify (DEF-hand.R)
// and plain R_Hand / Hand_R — plus clip-name synonyms (fire→shoot, walk_fwd→walk, die→death). All pure,
// no three.js. The final check feeds a built pack.json back through the real validator.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoHumanoid,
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

// ── full humanoid auto-mapping (for the procedural motion retarget) ──────────────────────────────

// Fuller humanoid skeletons incl. arms (upper/fore) and both leg segments, per convention.
const MIXAMO_FULL = [
  'mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Spine1', 'mixamorig:Spine2', 'mixamorig:Neck', 'mixamorig:Head',
  'mixamorig:LeftShoulder', 'mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand',
  'mixamorig:RightShoulder', 'mixamorig:RightArm', 'mixamorig:RightForeArm', 'mixamorig:RightHand',
  'mixamorig:LeftUpLeg', 'mixamorig:LeftLeg', 'mixamorig:LeftFoot',
  'mixamorig:RightUpLeg', 'mixamorig:RightLeg', 'mixamorig:RightFoot',
];
const UE_FULL = [
  'pelvis', 'spine_01', 'spine_03', 'neck_01', 'head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r',
];

test('autoHumanoid maps the full skeleton on Mixamo naming (upper≠fore arm, thigh≠calf, sides right)', () => {
  const { bones } = autoHumanoid(MIXAMO_FULL);
  assert.equal(sideOf(bones.upperArmR!), 'R'); assert.equal(sideOf(bones.foreArmR!), 'R');
  assert.notEqual(bones.upperArmR, bones.foreArmR, 'upper vs fore arm distinct');
  assert.ok(/Arm$/.test(bones.upperArmR!) && /ForeArm$/.test(bones.foreArmR!), `${bones.upperArmR} / ${bones.foreArmR}`);
  assert.notEqual(bones.thighR, bones.calfR, 'thigh vs calf distinct');
  assert.ok(/UpLeg$/.test(bones.thighR!) && /:RightLeg$/.test(bones.calfR!), `${bones.thighR} / ${bones.calfR}`);
  assert.ok(bones.hips && bones.spine && bones.chest && bones.neck && bones.head);
  assert.notEqual(bones.spine, bones.chest, 'two spine joints');
});

test('autoHumanoid maps the full skeleton on UE mannequin naming (different bone axes in practice)', () => {
  const { bones } = autoHumanoid(UE_FULL);
  assert.equal(bones.hips, 'pelvis');
  assert.equal(bones.upperArmR, 'upperarm_r'); assert.equal(bones.foreArmR, 'lowerarm_r');
  assert.equal(bones.thighR, 'thigh_r'); assert.equal(bones.calfR, 'calf_r'); assert.equal(bones.footR, 'foot_r');
  assert.equal(bones.spine, 'spine_01'); assert.equal(bones.chest, 'spine_03');
  // enough to drive the procedural motion
  assert.ok(bones.hips && bones.thighL && bones.calfL && bones.upperArmL && bones.foreArmL);
});

test('autoHumanoid symmetry boost: both sides found with mirror names raises confidence', () => {
  const both = autoHumanoid(UE_FULL).conf;
  const oneSide = autoHumanoid(UE_FULL.filter((b) => !b.endsWith('_l'))).conf; // drop all left bones
  assert.ok((both.thighR ?? 0) > (oneSide.thighR ?? 0), 'thighR more confident when its mirror exists');
});

// a tiny hierarchical glTF so summarizeGltf computes joint parents + heights (Y-up)
function hierGltf(chain: Array<{ name: string; parent: number; y: number }>) {
  const nodes = chain.map((c) => ({ name: c.name, translation: [0, c.y, 0] as [number, number, number], children: [] as number[] }));
  chain.forEach((c, i) => { if (c.parent >= 0) nodes[c.parent]!.children.push(i); });
  const joints = chain.map((_, i) => i);
  return { asset: { version: '2.0' }, nodes, skins: [{ joints }], meshes: [], accessors: [], animations: [] };
}

test('autoHumanoid chain + height refinement rewards a well-ordered skeleton', () => {
  // hips → spine → chest → neck → head, and hips → thigh → calf → foot (local Y deltas)
  const g = hierGltf([
    { name: 'Hips', parent: -1, y: 0.95 }, { name: 'Spine', parent: 0, y: 0.15 }, { name: 'Chest', parent: 1, y: 0.2 },
    { name: 'Neck', parent: 2, y: 0.18 }, { name: 'Head', parent: 3, y: 0.12 },
    { name: 'UpLeg_R', parent: 0, y: -0.05 }, { name: 'Leg_R', parent: 5, y: -0.45 }, { name: 'Foot_R', parent: 6, y: -0.45 },
  ]);
  const s = summarizeGltf(g);
  assert.ok(s.joints.length >= 8 && s.joints.find((j) => j.name === 'Leg_R')?.parent === 'UpLeg_R', 'joint parents computed');
  const flat = autoHumanoid(['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'UpLeg_R', 'Leg_R', 'Foot_R']); // no joint info
  const rich = autoHumanoid(s.boneNames, s.joints);                                                      // with structure
  assert.ok((rich.conf.head ?? 0) >= (flat.conf.head ?? 0), 'height order boosts head');
  assert.ok((rich.conf.calfR ?? 0) > (flat.conf.calfR ?? 0), 'calf-under-thigh chain boosts calf');
});

test('proposeImport gives a character a drivable humanoid map + the auto-motion note', () => {
  const summary = summarizeGltf(gltf({ bones: MIXAMO_FULL, clips: [], box: { min: [-0.3, 0, -0.2], max: [0.3, 1.8, 0.2] } }));
  const p = proposeImport(summary);
  assert.equal(p.kind, 'character');
  assert.ok(p.humanoid.hips && p.humanoid.thighL && p.humanoid.calfL && p.humanoid.upperArmR && p.humanoid.foreArmR, 'drivable map');
  assert.ok(p.warnings.some((w) => w.includes('자동 모션')), 'notes that clipless auto-motion applies');
  // and it round-trips through buildPackJson → validatePack with the humanoid field intact
  const entry: ImportEntry = { kind: 'character', key: 'jett', file: 'imported/j.glb', scale: p.scale, forwardAxis: p.forwardAxis, originY: p.originY, bones: p.bones, humanoid: p.humanoid, clips: p.clips };
  const { pack, issues } = validatePack(buildPackJson({}, [entry]));
  assert.equal(issues.filter((i) => i.fatal).length, 0, JSON.stringify(issues));
  assert.ok(pack.characters.jett!.humanoid?.calfR, 'humanoid map survives validation');
});

// ── animation-library files (FP_<Gun> / GN_<Gun>) ────────────────────────────────────────────────
import {
  animTargetFor, isSubjectResolved, weaponIdFromTokens, WEAPON_IDS, hintFromFileName,
} from '../../src/renderer/screens/matchday/pack-import.ts';

// A dumped motion file: a skeleton with clips but no mesh (meshes:[] → ~0 tris). FP arms rig = many
// bones; a gun rig = few. These must classify as 'animation', not fp-arms/weapon models.
function animGltf(opts: { bones: string[]; clips: string[] }) {
  const nodes: Array<Record<string, unknown>> = [];
  const jointIdx: number[] = [];
  for (const b of opts.bones) { jointIdx.push(nodes.length); nodes.push({ name: b }); }
  return {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes, meshes: [], skins: [{ joints: jointIdx }],
    animations: opts.clips.map((name) => ({ name, samplers: [], channels: [] })), accessors: [],
  };
}
const FP_ARM_BONES = Array.from({ length: 48 }, (_, i) => `arm_bone_${i}`);
const GUN_BONES = ['Root', 'Magazine', 'Slide', 'Trigger'];

test('guessKind: a clip-only mesh-less file is an animation (fp vs weapon by bone count)', () => {
  const fpAnim = summarizeGltf(animGltf({ bones: FP_ARM_BONES, clips: ['FP_Core_AK_S0_Fire', 'FP_Core_AK_S0_Reload', 'FP_Core_AK_S0_Equip', 'FP_Core_AK_S0_IdleAdd'] }));
  assert.equal(guessKind(fpAnim).kind, 'animation');
  assert.equal(animTargetFor(fpAnim), 'fp'); // many bones → arms
  const gnAnim = summarizeGltf(animGltf({ bones: GUN_BONES, clips: ['GN_Core_AK_S0_Fire', 'GN_Core_AK_S0_Reload'] }));
  assert.equal(guessKind(gnAnim).kind, 'animation');
  assert.equal(animTargetFor(gnAnim), 'weapon'); // few bones → gun
});

test('hint: FP_/GN_ prefixes and animations/ paths route to the animation library with the right gun', () => {
  const fp = hintFromFileName('FP_Vandal.glb', []);
  assert.deepEqual([fp.kind, fp.animTarget, fp.key], ['animation', 'fp', 'vandal']);
  const ak = hintFromFileName('agents_fp/animations/weapons/vandal/FP_Core_AK_S0.glb', []);
  assert.deepEqual([ak.kind, ak.animTarget, ak.key], ['animation', 'fp', 'vandal']); // AK codename → vandal; gun also in folder
  const gn = hintFromFileName('GN_Phantom.glb', []);
  assert.deepEqual([gn.kind, gn.animTarget, gn.key], ['animation', 'weapon', 'phantom']);
  // a lone "fp.glb" is generic arms, NOT an animation file
  assert.equal(hintFromFileName('fp.glb', []).kind, 'firstPerson');
  // an animations/ path with no gun in the file name still pulls the gun from the folder
  const folder = hintFromFileName('animations/weapons/operator/anim_00.glb', []);
  assert.deepEqual([folder.kind, folder.key], ['animation', 'operator']);
});

test('weaponIdFromTokens: WEAPON_IDS keys + ak→vandal codename, token-exact only', () => {
  assert.equal(weaponIdFromTokens(['fp', 'core', 'ak', 's0', 'fire']), 'vandal');
  assert.equal(weaponIdFromTokens(['reaver', 'vandal']), 'vandal');
  assert.equal(weaponIdFromTokens(['break', 'dance']), undefined); // "ak" is not a substring match
  assert.equal(weaponIdFromTokens(['nothing', 'here']), undefined);
});

test('bandit/warden are weapon ids (internal codenames): spectre-class / guardian-class', () => {
  assert.equal(WEAPON_IDS.bandit, 'smg');      // Bandit = Spectre
  assert.equal(WEAPON_IDS.warden, 'marksman'); // Warden = Guardian
  assert.deepEqual([hintFromFileName('GN_Bandit.glb', []).key, hintFromFileName('GN_Bandit.glb', []).animTarget], ['bandit', 'weapon']);
  assert.equal(hintFromFileName('weapons/warden/warden.glb', []).key, 'warden');
});

test('abilities/ path is always a prop, keyed <agent>:<kind> via the resolver; unmatched → 미지정', () => {
  const resolve = (name: string) => (name.toLowerCase().includes('owl') ? { agentSlug: 'sova', kind: 'orb' } : null);
  const owl = hintFromFileName('valorant_models/abilities/owl-drone/owl-drone.glb', [], resolve);
  assert.deepEqual([owl.kind, owl.key, owl.resolved], ['prop', 'sova:orb', true]);
  const plush = hintFromFileName('valorant_models/abilities/mystery-thing/mystery-thing.glb', [], resolve);
  assert.deepEqual([plush.kind, plush.key, plush.resolved], ['prop', undefined, false]); // unknown → 미지정
});

test('isSubjectResolved: concrete subjects resolve, generic defaults stay 미지정', () => {
  assert.equal(isSubjectResolved('character', 'jett'), true);
  assert.equal(isSubjectResolved('character', 'duelist'), false);
  assert.equal(isSubjectResolved('firstPerson', 'omen'), true);
  assert.equal(isSubjectResolved('firstPerson', 'default'), false);
  assert.equal(isSubjectResolved('weapon', 'vandal'), true);
  assert.equal(isSubjectResolved('weapon', 'rifle'), false); // bare class fallback
  assert.equal(isSubjectResolved('prop', 'omen:smoke'), true);
  assert.equal(isSubjectResolved('prop', 'smoke'), false);
  assert.equal(isSubjectResolved('animation', 'vandal'), true);
  assert.equal(isSubjectResolved('animation', ''), false);
});

test('buildPackJson: animation entries go to the animations library; empty-key (미지정) entries are skipped', () => {
  const entries: ImportEntry[] = [
    { kind: 'animation', key: 'vandal', animTarget: 'fp', file: 'imported/FP_Vandal.glb', scale: 1, forwardAxis: '+z', originY: 0, bones: {}, clips: {} },
    { kind: 'animation', key: 'vandal', animTarget: 'weapon', file: 'imported/GN_Vandal.glb', scale: 1, forwardAxis: '+z', originY: 0, bones: {}, clips: {} },
    { kind: 'character', key: '', file: 'imported/mystery.glb', scale: 1, forwardAxis: '+z', originY: 0, bones: {}, clips: {} }, // 미지정 → not saved
  ];
  const json = buildPackJson({}, entries) as { animations: { fp: Record<string, string>; weapon: Record<string, string> }; characters: Record<string, unknown> };
  assert.equal(json.animations.fp.vandal, 'imported/FP_Vandal.glb');
  assert.equal(json.animations.weapon.vandal, 'imported/GN_Vandal.glb');
  assert.equal(Object.keys(json.characters).length, 0, 'the unassigned character was skipped');
  const { issues } = validatePack(json);
  assert.equal(issues.filter((i) => i.fatal).length, 0, JSON.stringify(issues));
});

test('autoHumanoid maps the VALORANT arm convention (Clavicle→Shoulder→Elbow→Hand), verified from real dumps', () => {
  // Real VALORANT rig bone names (from a dumped first-person arm skeleton). "Shoulder" is the UPPER ARM
  // and "Elbow" is the forearm here — the mapping that used to fail (task problem 5, the arm half).
  const VAL_ARMS = [
    'Pelvis', 'Spine1', 'Spine2', 'Neck', 'Head',
    'L_Clavicle', 'L_Shoulder', 'L_Elbow', 'L_Hand', 'L_ShoulderPad', 'L_Elbow_Ndl', 'L_Twist1', 'L_HandTwist',
    'R_Clavicle', 'R_Shoulder', 'R_Elbow', 'R_Hand', 'R_ShoulderPad', 'R_Elbow_Ndl', 'R_Twist1', 'R_HandTwist',
  ];
  const { bones } = autoHumanoid(VAL_ARMS);
  assert.equal(bones.shoulderL, 'L_Clavicle', 'clavicle → shoulder slot');
  assert.equal(bones.upperArmL, 'L_Shoulder', 'Shoulder bone → UPPER ARM (VALORANT convention)');
  assert.equal(bones.foreArmL, 'L_Elbow', 'Elbow bone → forearm (not the _Ndl helper/twist)');
  assert.equal(bones.handL, 'L_Hand');
  assert.equal(bones.upperArmR, 'R_Shoulder');
  assert.equal(bones.foreArmR, 'R_Elbow');
});

test('autoHumanoid still maps Mixamo arms (Shoulder = clavicle there, no separate Clavicle bone)', () => {
  // Mixamo: RightShoulder is the CLAVICLE, RightArm the upper arm, RightForeArm the forearm. The VALORANT
  // remap must NOT fire here (no "Clavicle"-named bone), so these keep the standard mapping.
  const MIX = ['mixamorig:RightShoulder', 'mixamorig:RightArm', 'mixamorig:RightForeArm', 'mixamorig:RightHand',
    'mixamorig:LeftShoulder', 'mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand'];
  const { bones } = autoHumanoid(MIX);
  assert.equal(bones.shoulderR, 'mixamorig:RightShoulder', 'Mixamo Shoulder stays the clavicle slot');
  assert.equal(bones.upperArmR, 'mixamorig:RightArm', 'Mixamo Arm stays the upper arm');
  assert.equal(bones.foreArmR, 'mixamorig:RightForeArm');
});

test('autoHumanoid maps VALORANT-style legs by joint name (Hip→thigh, Knee→calf) without stealing the hips root', () => {
  // Parallel to the arm (Shoulder/Elbow): the thigh is "Hip" and the calf "Knee" (foot keeps its name).
  // The central root must stay on Pelvis, not a per-side L_Hip.
  const names = ['Pelvis', 'Spine1', 'Spine2', 'Neck', 'Head',
    'L_Hip', 'L_Knee', 'L_Foot', 'R_Hip', 'R_Knee', 'R_Foot'];
  const { bones } = autoHumanoid(names);
  assert.equal(bones.hips, 'Pelvis', 'central root stays Pelvis, not L_Hip');
  assert.equal(bones.thighL, 'L_Hip', 'Hip bone → thigh');
  assert.equal(bones.calfL, 'L_Knee', 'Knee bone → calf');
  assert.equal(bones.thighR, 'R_Hip');
  assert.equal(bones.calfR, 'R_Knee');
  // the common segment-named conventions still map (regression guard)
  for (const [t, c] of [['L_Thigh', 'L_Calf'], ['L_UpLeg', 'L_LowLeg'], ['thigh_l', 'calf_l']]) {
    const b = autoHumanoid(['Pelvis', t, c, 'L_Foot']).bones;
    assert.equal(b.thighL, t, `${t} still maps`); assert.equal(b.calfL, c, `${c} still maps`);
    assert.equal(b.hips, 'Pelvis');
  }
});

test('autoHumanoid on real dumped VALORANT rig names: full-body and first-person, garment/prop bones do not steal roles', () => {
  // Bone names as extracted from real dumped skins (names only). Order matters: the garment "Collar"
  // bones precede the Clavicle chain in the skin, which used to hand them the clavicle slot.
  const FULL_BODY = [
    'Skeleton', 'Root', 'Splitter', 'Spine1', 'Spine2', 'Spine3', 'Spine4', 'Neck', 'Head', 'Jaw',
    'L_Cheek_In', 'R_Cheek_In', 'L_CS_Hair_A_01', 'R_CS_Hair_A_01', 'Collar',
    'R_Collar_A_01', 'L_Collar_A_01', 'L_Collar_B_01', 'R_Collar_B_01', 'Neck_MasterWeaponAim_Offset_FK',
    'L_Clavicle', 'L_Shoulder', 'L_Elbow', 'L_Hand', 'L_Thumb1', 'L_WeaponPoint', 'L_Index0', 'L_Elbow_Ndl',
    'L_Elbow_Twst1', 'L_Arm_Tassel_01', 'L_Shoulder_Twst1', 'L_Shoulder_Helper',
    'R_Clavicle', 'R_Shoulder', 'R_Elbow', 'R_Hand', 'R_Thumb1', 'R_WeaponPoint', 'R_Hand_L_Hand_IK', 'R_Elbow_Ndl',
    'R_Elbow_Twst1', 'R_Shoulder_Twst1', 'R_Shoulder_Helper',
    'Spine4_Offset', 'Spine4_MasterWeaponAim_Offset_FK', 'Spine1_Offset', 'Pelvis',
    'L_Hip', 'L_Knee', 'L_Knee_Ndl', 'L_Foot', 'L_Toe', 'L_Knee_Twist1', 'L_Hip_Twst1',
    'R_Hip', 'R_Knee', 'R_Knee_Ndl', 'R_Foot', 'R_Toe', 'R_Knee_Twist1', 'R_Hip_Twst1',
    'Belt', 'Belt_01', 'MasterWeaponAim', 'MasterWeapon', 'L_WeaponMaster', 'R_WeaponMaster',
    'L_Weapon_HandTarget', 'L_Weapon_HandOffset', 'R_Weapon_HandTarget',
  ];
  const { bones } = autoHumanoid(FULL_BODY);
  assert.deepEqual(bones, {
    hips: 'Pelvis', spine: 'Spine1', chest: 'Spine2', neck: 'Neck', head: 'Head',
    shoulderL: 'L_Clavicle', upperArmL: 'L_Shoulder', foreArmL: 'L_Elbow', handL: 'L_Hand',
    shoulderR: 'R_Clavicle', upperArmR: 'R_Shoulder', foreArmR: 'R_Elbow', handR: 'R_Hand',
    thighL: 'L_Hip', calfL: 'L_Knee', footL: 'L_Foot',
    thighR: 'R_Hip', calfR: 'R_Knee', footR: 'R_Foot',
  });

  // other garment/prop variants seen across the dump
  for (const extra of [['L_Collar', 'R_Collar'], ['L_Collar', 'R_CollarFront'], ['L_Collar_Flap_01', 'R_Collar_Flap_01'], ['L_Collar_02', 'R_Collar_02']]) {
    const b = autoHumanoid([...extra, ...FULL_BODY.filter((n) => !/Collar/.test(n))]).bones;
    assert.equal(b.shoulderL, 'L_Clavicle', `${extra[0]} must not take the clavicle slot`);
    assert.equal(b.shoulderR, 'R_Clavicle', `${extra[1]} must not take the clavicle slot`);
  }
  const prop = autoHumanoid(['L_GlassLeg', 'R_GlassLeg', ...FULL_BODY]).bones;
  assert.equal(prop.calfL, 'L_Knee', 'a "...Leg" prop bone must not take the calf');
  assert.equal(prop.calfR, 'R_Knee');

  // first-person arms rig: no pelvis/spine/legs at all → only the arm chain maps
  const FIRST_PERSON = [
    'Skeleton', 'Root', 'L_Clavicle', 'L_Shoulder', 'L_ShoulderPad', 'L_Elbow', 'L_Hand', 'L_Thenar', 'L_Thumb_Pad',
    'L_Thumb1', 'L_WeaponPoint', 'L_Palm_Fold', 'L_Index0', 'L_Elbow_Ndl', 'L_HandTwist', 'L_Wrist_Upper',
    'L_Wrist_Inner', 'L_Twist1', 'L_Arm_Tassel', 'L_Wrist_Lower', 'Camera', 'VFX_Camera',
    'R_Clavicle', 'R_Shoulder', 'R_Elbow', 'R_Hand', 'R_Thenar', 'R_Thumb1', 'R_Palm_Fold', 'R_WeaponPoint',
    'R_Twist1', 'R_Wrist_Lower', 'R_Elbow_Ndl', 'R_HandTwist', 'R_Wrist_Upper', 'R_Wrist_Inner', 'R_ShoulderPad',
    'MasterWeapon', 'WeaponGameOverride', 'R_Weapon_HandTarget', 'L_Weapon_HandTarget', 'L_Weapon_HandOffset',
    'L_WeaponMaster', 'R_WeaponMaster', 'WeaponADS',
  ];
  assert.deepEqual(autoHumanoid(FIRST_PERSON).bones, {
    shoulderL: 'L_Clavicle', upperArmL: 'L_Shoulder', foreArmL: 'L_Elbow', handL: 'L_Hand',
    shoulderR: 'R_Clavicle', upperArmR: 'R_Shoulder', foreArmR: 'R_Elbow', handR: 'R_Hand',
  });
});

test('chest anchors to the spine segment the clavicles attach to (multi-segment VALORANT spine)', () => {
  // A 4-segment spine (Spine1..Spine4) with clavicles hanging off Spine3. A plain contains-match would
  // put the chest at Spine2 (first match); with joint structure the chest should follow the clavicle to
  // Spine3 — the natural upper-torso anchor for aim/twist.
  const g = gltf({
    bones: ['Pelvis', 'Spine1', 'Spine2', 'Spine3', 'Spine4', 'Neck', 'Head',
      'L_Clavicle', 'L_Shoulder', 'L_Elbow', 'L_Hand', 'R_Clavicle', 'R_Shoulder', 'R_Elbow', 'R_Hand'],
    box: { min: [-0.3, 0, -0.2], max: [0.3, 1.8, 0.2] },
  });
  // wire a parent chain: Pelvis→Spine1→Spine2→Spine3→(Neck, L/R_Clavicle→Shoulder→Elbow→Hand), Spine3→Spine4
  const nodes = g.nodes as Array<Record<string, unknown>>;
  const idx = (nm: string) => nodes.findIndex((n) => n.name === nm);
  const kids: Record<string, string[]> = {
    Pelvis: ['Spine1'], Spine1: ['Spine2'], Spine2: ['Spine3'], Spine3: ['Spine4', 'Neck', 'L_Clavicle', 'R_Clavicle'],
    Neck: ['Head'], L_Clavicle: ['L_Shoulder'], L_Shoulder: ['L_Elbow'], L_Elbow: ['L_Hand'],
    R_Clavicle: ['R_Shoulder'], R_Shoulder: ['R_Elbow'], R_Elbow: ['R_Hand'],
  };
  for (const [p, cs] of Object.entries(kids)) nodes[idx(p)]!.children = cs.map(idx);
  const s = summarizeGltf(g);
  const { bones } = autoHumanoid(s.boneNames, s.joints);
  assert.equal(bones.spine, 'Spine1');
  assert.equal(bones.chest, 'Spine3', 'chest follows the clavicle parent, not the first spine2 match');
  assert.equal(bones.shoulderL, 'L_Clavicle');
  assert.equal(bones.upperArmL, 'L_Shoulder');
});

test('clip mapping: a loose contains-match never takes another slot\'s clear clip (real gun motion names)', () => {
  // "BasePistol" contains the idle synonym "base": mapped in slot order, idle took the Fire clip and the
  // gun had no fire motion at all. Strongest pairs must claim first.
  const pistol = ['FP_Core_BasePistol_S0_Equip', 'FP_Core_BasePistol_S0_Fire', 'FP_Core_BasePistol_S0_IdleAdd', 'FP_Core_BasePistol_S0_Inspect', 'FP_Core_BasePistol_S0_Reload'];
  assert.deepEqual(autoFpClips(pistol).clips, {
    equip: 'FP_Core_BasePistol_S0_Equip', idle: 'FP_Core_BasePistol_S0_IdleAdd', fire: 'FP_Core_BasePistol_S0_Fire',
    reload: 'FP_Core_BasePistol_S0_Reload', inspect: 'FP_Core_BasePistol_S0_Inspect',
  });
  // additive-suffixed fire, a pose-named idle, and an alternate fire next to the main one
  const burst = autoFpClips(['FP_Core_Burst_S0_Equip', 'FP_Core_Burst_S0_FireAdd', 'FP_Core_Burst_S0_IdleAdd', 'FP_Core_Burst_S0_Inspect', 'FP_Core_Burst_S0_Reload']).clips;
  assert.equal(burst.fire, 'FP_Core_Burst_S0_FireAdd'); assert.equal(burst.idle, 'FP_Core_Burst_S0_IdleAdd');
  const pump = autoFpClips(['FP_Core_PumpShotgun_Fire_Alt', 'FP_Core_PumpShotgun_S0_Equip', 'FP_Core_PumpShotgun_S0_Fire', 'FP_Core_PumpShotgun_S0_IdleAdd', 'FP_Core_PumpShotgun_S0_Reload']).clips;
  assert.equal(pump.fire, 'FP_Core_PumpShotgun_S0_Fire', 'the main fire clip beats the alternate');
  assert.deepEqual(autoWeaponClips(['GN_Core_AK_S0_Equip', 'GN_Core_AK_S0_Fire', 'GN_Core_AK_S0_Reload']).clips, { fire: 'GN_Core_AK_S0_Fire', reload: 'GN_Core_AK_S0_Reload', equip: 'GN_Core_AK_S0_Equip' });
});

test('first-person weapon bone: a right weapon-master bone wins over prop sockets and the bare hand', () => {
  const g = autoWeaponBone(['Root', 'R_Hand', 'Gauntlet_Socket', 'MasterWeapon', 'L_WeaponMaster', 'R_WeaponMaster', 'R_Weapon_HandTarget']);
  assert.equal(g.name, 'R_WeaponMaster');
});
