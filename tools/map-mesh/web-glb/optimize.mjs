#!/usr/bin/env node
// Shrink a vertex-coloured VALORANT map GLB for web/app delivery — in Node, no Blender.
//
//   node optimize.mjs <in.glb> <out.glb> [--ratio 0.6] [--error 0.01] [--no-simplify]
//
// The user's map meshes (~/ProjectV-assets/maps/glb/<map>.glb) are ~390k tris, 16–19 MB, carry
// vertex colours and NO textures. This does, in order:
//   · prune + dedup           — drop unused data and identical accessors/meshes
//   · weld                     — merge coincident vertices (smaller index, better compression)
//   · simplify (optional)      — meshoptimizer decimation to --ratio of the triangles (a coarser LOD),
//                                error-bounded by --error; skip with --no-simplify to keep every tri
//   · quantize                 — pack positions/normals/colours to fewer bits (KHR_mesh_quantization)
//   · Meshopt compression      — EXT_meshopt_compression (three.js reads it via MeshoptDecoder)
//
// Output stays OUTSIDE git (never commit map binaries — docs/LICENSE_AUDIT.md §2.0b, HANDOFF §6).
// NOTE: three's GLTFLoader needs MeshoptDecoder registered to read a Meshopt-compressed GLB. The app's
// loader (assets.ts / CamStage3D) does not register it today, so a compressed GLB needs that wiring
// first (see the README). Pass --no-meshopt for a quantized-only GLB that today's loader reads as-is.
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, weld, quantize, simplify } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

function arg(name, def) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : def; }
const has = (name) => process.argv.includes(name);

async function main() {
  const [inPath, outPath] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!inPath || !outPath) { console.error('usage: node optimize.mjs <in.glb> <out.glb> [--ratio 0.6] [--error 0.01] [--no-simplify] [--no-meshopt]'); process.exit(2); }
  const ratio = Number(arg('--ratio', '0.6'));
  const error = Number(arg('--error', '0.01'));
  const doSimplify = !has('--no-simplify');
  const doMeshopt = !has('--no-meshopt');

  await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions(KHRONOS_EXTENSIONS.concat(EXTMeshoptCompression))
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.simplifier': MeshoptSimplifier });

  const doc = await io.read(inPath);
  const before = statSync(inPath).size;

  const steps = [prune(), dedup(), weld({ tolerance: 0.0001 })];
  if (doSimplify && ratio < 1) steps.push(simplify({ simplifier: MeshoptSimplifier, ratio, error }));
  steps.push(quantize({ pattern: /.*/, quantizePosition: 14, quantizeNormal: 10, quantizeColor: 8, quantizeTexcoord: 12 }));
  await doc.transform(...steps);

  if (doMeshopt) doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });

  await io.write(outPath, doc);
  const after = statSync(outPath).size;
  const tris = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())
    .reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION')?.getCount() ?? 0) / 3, 0);
  console.log(JSON.stringify({
    in: inPath, out: outPath, simplify: doSimplify ? ratio : 1, meshopt: doMeshopt,
    bytesIn: before, bytesOut: after, ratio: +(after / before).toFixed(3),
    triangles: Math.round(tris),
  }));
}
main().catch((e) => { console.error(e?.stack ?? e); process.exit(1); });
