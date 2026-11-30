// Generate synthetic SKINNED humanoid glTF fixtures for the procedural-motion-retarget tests/e2e:
// a blocky "robot" with a real skeleton (skin + inverseBindMatrices + JOINTS_0/WEIGHTS_0), each body
// segment a box rigidly weighted to one bone, and NO animation clips — so the retarget is what makes it
// move. Two are emitted with different naming conventions AND different bone axes:
//   - humanoid-mixamo.gltf : Mixamo names (mixamorig:RightUpLeg …), bones at bind identity
//   - humanoid-ue.gltf     : UE mannequin names (thigh_r …), limb bones carry a 90° bind twist about
//                            their own axis (axis-independence check)
// These are ORIGINAL abstract shapes (not any game asset). Run: node test/fixtures/pack/make-humanoid-fixtures.mjs
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const dir = path.dirname(fileURLToPath(import.meta.url));

// role → [Mixamo name, UE name]; plus local translation, parent role, box half-size and whether it is a limb
const SKEL = [
  ['hips', 'mixamorig:Hips', 'pelvis', [0, 0.95, 0], null, [0.12, 0.1, 0.16], false],
  ['spine', 'mixamorig:Spine', 'spine_01', [0, 0.18, 0], 'hips', [0.11, 0.12, 0.15], false],
  ['chest', 'mixamorig:Spine2', 'spine_03', [0, 0.2, 0], 'spine', [0.13, 0.13, 0.17], false],
  ['neck', 'mixamorig:Neck', 'neck_01', [0, 0.16, 0], 'chest', [0.05, 0.06, 0.05], false],
  ['head', 'mixamorig:Head', 'head', [0, 0.12, 0], 'neck', [0.1, 0.12, 0.11], false],
  ['shoulderL', 'mixamorig:LeftShoulder', 'clavicle_l', [0, 0.12, -0.08], 'chest', [0.05, 0.05, 0.08], false],
  ['upperArmL', 'mixamorig:LeftArm', 'upperarm_l', [0, 0, -0.12], 'shoulderL', [0.05, 0.15, 0.05], true],
  ['foreArmL', 'mixamorig:LeftForeArm', 'lowerarm_l', [0, -0.28, 0], 'upperArmL', [0.045, 0.14, 0.045], true],
  ['handL', 'mixamorig:LeftHand', 'hand_l', [0, -0.26, 0], 'foreArmL', [0.05, 0.07, 0.05], false],
  ['shoulderR', 'mixamorig:RightShoulder', 'clavicle_r', [0, 0.12, 0.08], 'chest', [0.05, 0.05, 0.08], false],
  ['upperArmR', 'mixamorig:RightArm', 'upperarm_r', [0, 0, 0.12], 'shoulderR', [0.05, 0.15, 0.05], true],
  ['foreArmR', 'mixamorig:RightForeArm', 'lowerarm_r', [0, -0.28, 0], 'upperArmR', [0.045, 0.14, 0.045], true],
  ['handR', 'mixamorig:RightHand', 'hand_r', [0, -0.26, 0], 'foreArmR', [0.05, 0.07, 0.05], false],
  ['thighL', 'mixamorig:LeftUpLeg', 'thigh_l', [0, -0.05, -0.1], 'hips', [0.07, 0.22, 0.07], true],
  ['calfL', 'mixamorig:LeftLeg', 'calf_l', [0, -0.45, 0], 'thighL', [0.06, 0.22, 0.06], true],
  ['footL', 'mixamorig:LeftFoot', 'foot_l', [0, -0.45, 0], 'calfL', [0.07, 0.05, 0.13], false],
  ['thighR', 'mixamorig:RightUpLeg', 'thigh_r', [0, -0.05, 0.1], 'hips', [0.07, 0.22, 0.07], true],
  ['calfR', 'mixamorig:RightLeg', 'calf_r', [0, -0.45, 0], 'thighR', [0.06, 0.22, 0.06], true],
  ['footR', 'mixamorig:RightFoot', 'foot_r', [0, -0.45, 0], 'calfR', [0.07, 0.05, 0.13], false],
];

function buildSkinnedGltf(nameIndex, twistLimbs) {
  // 1) build the bone hierarchy with three to get bind world matrices
  const byRole = new Map();
  const root = new THREE.Group();
  for (const [role, , , trans, parentRole, , isLimb] of SKEL) {
    const b = new THREE.Bone(); b.name = SKEL.find((s) => s[0] === role)[1 + nameIndex];
    b.position.set(...trans);
    if (twistLimbs && isLimb) b.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    (parentRole ? byRole.get(parentRole) : root).add(b);
    byRole.set(role, b);
  }
  root.updateMatrixWorld(true);

  const roles = SKEL.map((s) => s[0]);
  const jointBones = roles.map((r) => byRole.get(r));

  // 2) rigid boxes: one per bone, 8 corners at the bone's world position, fully weighted to that joint
  const pos = [], idx = [], joints = [], weights = [];
  let base = 0; const wp = new THREE.Vector3();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  SKEL.forEach(([role, , , , , half], ji) => {
    jointBones[ji].getWorldPosition(wp);
    const [hx, hy, hz] = half;
    for (let c = 0; c < 8; c++) {
      const x = wp.x + (c & 1 ? hx : -hx), y = wp.y + (c & 2 ? hy : -hy), z = wp.z + (c & 4 ? hz : -hz);
      pos.push(x, y, z); joints.push(ji, 0, 0, 0); weights.push(1, 0, 0, 0);
      min[0] = Math.min(min[0], x); min[1] = Math.min(min[1], y); min[2] = Math.min(min[2], z);
      max[0] = Math.max(max[0], x); max[1] = Math.max(max[1], y); max[2] = Math.max(max[2], z);
    }
    const q = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0];
    for (const i of q) idx.push(base + i);
    base += 8;
  });

  // 3) inverse bind matrices (column-major, = world bind inverse)
  const ibm = [];
  for (const b of jointBones) { const m = b.matrixWorld.clone().invert(); for (const e of m.elements) ibm.push(e); }

  // 4) pack buffers
  const f32 = (a) => new Float32Array(a), u16 = (a) => new Uint16Array(a), u8 = (a) => new Uint8Array(a);
  const segPos = f32(pos), segIdx = u16(idx), segJoint = u8(joints.concat(new Array((4 - (joints.length % 4)) % 4).fill(0))), segW = f32(weights), segIbm = f32(ibm);
  // pad each segment to 4-byte alignment
  const pad4 = (n) => (n % 4 === 0 ? 0 : 4 - (n % 4));
  const segs = [segPos, segIdx, segJoint, segW, segIbm];
  const views = []; let off = 0; const chunks = [];
  for (const s of segs) {
    const bytes = new Uint8Array(s.buffer, s.byteOffset, s.byteLength);
    views.push({ byteOffset: off, byteLength: s.byteLength });
    chunks.push(bytes); off += s.byteLength; const p = pad4(off); if (p) { chunks.push(new Uint8Array(p)); off += p; }
  }
  const total = off; const buf = new Uint8Array(total); let o2 = 0; for (const c of chunks) { buf.set(c, o2); o2 += c.length; }
  const b64 = Buffer.from(buf).toString('base64');
  const bufferViews = views.map((v) => ({ buffer: 0, byteOffset: v.byteOffset, byteLength: v.byteLength }));
  const nJoint = jointBones.length;
  const accessors = [
    { bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max }, // 0 POSITION
    { bufferView: 1, componentType: 5123, count: idx.length, type: 'SCALAR' },             // 1 indices (u16)
    { bufferView: 2, componentType: 5121, count: pos.length / 3, type: 'VEC4' },            // 2 JOINTS_0 (u8)
    { bufferView: 3, componentType: 5126, count: pos.length / 3, type: 'VEC4' },            // 3 WEIGHTS_0
    { bufferView: 4, componentType: 5126, count: nJoint, type: 'MAT4' },                    // 4 inverseBindMatrices
  ];

  // 5) nodes: the joint nodes (mirroring the hierarchy) + one skinned-mesh node
  const nodes = [];
  const roleToNode = new Map();
  SKEL.forEach(([role, , , trans, , , isLimb]) => { roleToNode.set(role, nodes.length); nodes.push({ name: byRole.get(role).name, translation: trans, children: [] }); });
  SKEL.forEach(([role, , , , parentRole]) => { if (parentRole) nodes[roleToNode.get(parentRole)].children.push(roleToNode.get(role)); });
  if (twistLimbs) SKEL.forEach(([role, , , , , , isLimb]) => { if (isLimb) { const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2); nodes[roleToNode.get(role)].rotation = [q.x, q.y, q.z, q.w]; } });
  const meshNodeIdx = nodes.length; nodes.push({ name: 'Body', mesh: 0, skin: 0 });

  const gltf = {
    asset: { version: '2.0', generator: 'projectv-synthetic-humanoid' },
    scene: 0,
    scenes: [{ nodes: [roleToNode.get('hips'), meshNodeIdx] }],
    nodes,
    meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 2, WEIGHTS_0: 3 }, indices: 1 }] }],
    skins: [{ inverseBindMatrices: 4, joints: SKEL.map((s) => roleToNode.get(s[0])), skeleton: roleToNode.get('hips') }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.45, 0.55, 0.62, 1] } }],
    accessors, bufferViews,
    buffers: [{ byteLength: total, uri: `data:application/octet-stream;base64,${b64}` }],
  };
  gltf.meshes[0].primitives[0].material = 0;
  return gltf;
}

const mixamo = buildSkinnedGltf(0, false);   // Mixamo names, straight axes
const ue = buildSkinnedGltf(1, true);          // UE names, 90° limb twist
await writeFile(path.join(dir, 'humanoid-mixamo.gltf'), JSON.stringify(mixamo));
await writeFile(path.join(dir, 'humanoid-ue.gltf'), JSON.stringify(ue));
console.log('wrote humanoid-mixamo.gltf, humanoid-ue.gltf to', dir);
