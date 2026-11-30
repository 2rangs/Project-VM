// Generate tiny, self-contained synthetic glTF fixtures for the model-pack tests/e2e: a generic box
// "character" with named nodes (Body/Head/WeaponR) + Idle/Run/Fire clips, and a box "weapon" with
// Fire/Reload clips. These are ORIGINAL, abstract shapes (not any game asset) used only to exercise
// the pack loader + in-match swap. Run: node test/fixtures/pack/make-fixtures.mjs
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const f32 = (arr) => new Float32Array(arr);
const u32 = (arr) => new Uint32Array(arr);

/** Build a minimal glTF 2.0 JSON (one box mesh + extra named nodes + node-translation clips). */
function buildGltf(clipNames, extraNodes) {
  // box: 8 corners, 12 triangles
  const h = 0.9, w = 0.2;
  const pos = f32([
    -w, 0, -w, w, 0, -w, w, 2 * h, -w, -w, 2 * h, -w,
    -w, 0, w, w, 0, w, w, 2 * h, w, -w, 2 * h, w,
  ]);
  const idx = u32([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0]);
  const input = f32([0, 1]);                                   // keyframe times
  const outputs = clipNames.map((_, i) => f32([0, h, 0, 0, h + 0.03 * (i + 1), 0])); // Body translation per clip

  // pack segments into one buffer, each aligned to 4 bytes (all are already multiples of 4)
  const segs = [pos, idx, input, ...outputs];
  const sizes = segs.map((s) => s.byteLength);
  const total = sizes.reduce((a, b) => a + b, 0);
  const buf = new Uint8Array(total);
  let off = 0; const offsets = [];
  for (const s of segs) { offsets.push(off); buf.set(new Uint8Array(s.buffer, s.byteOffset, s.byteLength), off); off += s.byteLength; }
  const b64 = Buffer.from(buf).toString('base64');

  const bufferViews = segs.map((s, i) => ({ buffer: 0, byteOffset: offsets[i], byteLength: sizes[i] }));
  const min = [-w, 0, -w], max = [w, 2 * h, w];
  const accessors = [
    { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min, max },      // 0 POSITION
    { bufferView: 1, componentType: 5125, count: idx.length, type: 'SCALAR' },      // 1 indices
    { bufferView: 2, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] }, // 2 anim input
    ...clipNames.map((_, i) => ({ bufferView: 3 + i, componentType: 5126, count: 2, type: 'VEC3' })), // 3.. outputs
  ];
  const nodes = [{ name: 'Body', mesh: 0 }, ...extraNodes];
  const animations = clipNames.map((name, i) => ({
    name,
    samplers: [{ input: 2, output: 3 + i, interpolation: 'LINEAR' }],
    channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
  }));
  return {
    asset: { version: '2.0', generator: 'projectv-synthetic-fixture' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.4, 0.55, 0.7, 1] } }],
    animations,
    accessors,
    bufferViews,
    buffers: [{ byteLength: total, uri: `data:application/octet-stream;base64,${b64}` }],
  };
}

const character = buildGltf(['Idle', 'Run', 'Fire'], [
  { name: 'Head', translation: [0, 1.6, 0] },
  { name: 'WeaponR', translation: [0.2, 1.1, 0.1] },
]);
const weapon = buildGltf(['Fire', 'Reload'], []); // a plain box with clips; no bones needed
const fpArms = buildGltf(['Idle', 'Fire', 'Reload'], [{ name: 'Hand_R', translation: [0.12, -0.1, -0.3] }]); // 1st-person arms with a weapon bone

const pack = {
  name: '합성 테스트 팩', author: 'projectv-tests', version: 1,
  characters: { duelist: { file: 'synthetic-char.gltf', forwardAxis: '+z', bones: { head: 'Head', weaponSocket: 'WeaponR' }, clips: { idle: 'Idle', run: 'Run', shoot: 'Fire' } } },
  firstPerson: { default: { file: 'synthetic-fp.gltf', camOffset: [0, -0.1, -0.3], fov: 70, weaponBone: 'Hand_R', clips: { idle: 'Idle', fire: 'Fire', reload: 'Reload' } } },
  weapons: { rifle: { file: 'synthetic-weapon.gltf', muzzle: { pos: [0.3, 0.9, 0] }, clips: { fire: 'Fire', reload: 'Reload' } } },
};

await writeFile(path.join(dir, 'synthetic-char.gltf'), JSON.stringify(character));
await writeFile(path.join(dir, 'synthetic-weapon.gltf'), JSON.stringify(weapon));
await writeFile(path.join(dir, 'synthetic-fp.gltf'), JSON.stringify(fpArms));
await writeFile(path.join(dir, 'pack.json'), JSON.stringify(pack, null, 2));
console.log('wrote synthetic-char.gltf, synthetic-weapon.gltf, synthetic-fp.gltf, pack.json to', dir);
