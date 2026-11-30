// Self-verifying smoke test for optimize.mjs — no real map GLB needed (none in CI / the cloud
// container). Builds a synthetic vertex-coloured mesh, writes a GLB, runs the optimiser two ways,
// and asserts the output is a smaller, still-valid GLB with vertex colours intact.
//   node test-smoke.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert';
import { Document, NodeIO } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const dir = mkdtempSync(path.join(tmpdir(), 'pv-webglb-'));
const src = path.join(dir, 'src.glb');

// a grid of vertex-coloured triangles (stand-in for a map's floor soup)
const N = 120, pos = [], col = [], idx = [];
for (let y = 0; y <= N; y++) for (let x = 0; x <= N; x++) { pos.push(x, Math.sin(x / 7) * Math.cos(y / 7) * 3, y); col.push((x / N), (y / N), 0.5, 1); }
const at = (x, y) => y * (N + 1) + x;
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { idx.push(at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y), at(x + 1, y + 1), at(x, y + 1)); }

const doc = new Document();
const buf = doc.createBuffer();
const prim = doc.createPrimitive()
  .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buf))
  .setAttribute('COLOR_0', doc.createAccessor().setType('VEC4').setArray(new Float32Array(col)).setBuffer(buf))
  .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(buf))
  .setMaterial(doc.createMaterial('m').setBaseColorFactor([1, 1, 1, 1]));
doc.createMesh().addPrimitive(prim);
doc.createScene().addChild(doc.createNode().setMesh(doc.getRoot().listMeshes()[0]));
await new NodeIO().write(src, doc);
const srcBytes = statSync(src).size;
const srcTris = idx.length / 3;

async function check(label, args, { expectExt }) {
  const out = path.join(dir, `${label}.glb`);
  const res = JSON.parse(execFileSync('node', [path.join(import.meta.dirname, 'optimize.mjs'), src, out, ...args], { encoding: 'utf8' }).trim().split('\n').pop());
  assert.ok(res.bytesOut < srcBytes, `${label}: output (${res.bytesOut}) should be smaller than source (${srcBytes})`);
  // read it back: valid GLB, still has vertex colours
  await MeshoptDecoder.ready; await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(KHRONOS_EXTENSIONS.concat(EXTMeshoptCompression))
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  const back = await io.read(out);
  const p = back.getRoot().listMeshes()[0].listPrimitives()[0];
  assert.ok(p.getAttribute('COLOR_0'), `${label}: vertex colours preserved`);
  const exts = back.getRoot().listExtensionsUsed().map((e) => e.extensionName);
  assert.equal(exts.includes('EXT_meshopt_compression'), expectExt, `${label}: meshopt ext ${expectExt ? 'present' : 'absent'}`);
  console.log(`ok  ${label.padEnd(16)} ${srcBytes} -> ${res.bytesOut} (${res.ratio}x), tris ${res.triangles}/${srcTris}, exts [${exts.join(',')}]`);
}

try {
  await check('meshopt-simplify', ['--ratio', '0.5', '--error', '0.02'], { expectExt: true });
  await check('quantized-only', ['--no-simplify', '--no-meshopt'], { expectExt: false });
  console.log('\nall smoke checks passed');
} finally { rmSync(dir, { recursive: true, force: true }); }
