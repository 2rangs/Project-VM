// Optimise a glTF/GLB for the low-spec target: dedup + weld + prune, resize oversized textures, apply
// meshopt (or draco) geometry compression, and — with --lods — emit a decimated medium-quality LOD
// beside the input (<name>.lod1.glb). Pure Node, no Blender.
//
//   node scripts/gltf-optimize.mjs <in.glb> [out.glb] [--lods] [--max-tex 1024] [--draco]
//
// Dependencies are optional and loaded lazily; each step that lacks its dep is skipped with a note, so
// the script still runs (just does less) in a minimal install. For the full pipeline:
//   npm i -D @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions \
//            meshoptimizer sharp draco3dgltf
//
// Quality tiers this feeds (models-registry.ts): the base (compressed) file is "high"; the generated
// lod1 (decimated + smaller textures) is "medium". "low" turns 3D off entirely and loads neither.

import path from 'node:path';
import { access } from 'node:fs/promises';

const args = process.argv.slice(2);
const positional = args.filter((a) => !a.startsWith('--'));
const inFile = positional[0];
if (!inFile) { console.error('usage: node scripts/gltf-optimize.mjs <in.glb> [out.glb] [--lods] [--max-tex N] [--draco]'); process.exit(2); }
const outFile = positional[1] && path.resolve(positional[1]) !== path.resolve(inFile) ? positional[1] : inFile;
const makeLods = args.includes('--lods');
const useDraco = args.includes('--draco');
const maxTex = Number(args[args.indexOf('--max-tex') + 1]) || 1024;
const exists = (p) => access(p).then(() => true, () => false);

async function tryImport(spec) { try { return await import(spec); } catch { return null; } }

const core = await tryImport('@gltf-transform/core');
if (!core) {
  console.error('[gltf-optimize] @gltf-transform/core is not installed — cannot optimise.');
  console.error('  npm i -D @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp');
  process.exit(1);
}
const fns = await tryImport('@gltf-transform/functions');
const ext = await tryImport('@gltf-transform/extensions');
const meshopt = await tryImport('meshoptimizer');
const sharpMod = await tryImport('sharp');

const { NodeIO } = core;
const io = new NodeIO();
if (ext) {
  const all = ext.ALL_EXTENSIONS ?? Object.values(ext).filter((v) => typeof v === 'function');
  io.registerExtensions(all);
  if (meshopt?.MeshoptEncoder) {
    await meshopt.MeshoptEncoder.ready;
    io.registerDependencies({ 'meshopt.encoder': meshopt.MeshoptEncoder, 'meshopt.decoder': meshopt.MeshoptDecoder });
  }
}

if (!(await exists(inFile))) { console.error(`[gltf-optimize] no such file: ${inFile}`); process.exit(1); }

async function optimise(doc, { tex, simplifyRatio }) {
  if (!fns) { console.warn('[gltf-optimize] @gltf-transform/functions missing — geometry/texture steps skipped'); return; }
  const steps = [];
  if (fns.dedup) steps.push(fns.dedup());
  if (fns.prune) steps.push(fns.prune());
  if (fns.weld) steps.push(fns.weld());
  if (simplifyRatio && fns.simplify && meshopt?.MeshoptSimplifier) {
    await meshopt.MeshoptSimplifier.ready;
    steps.push(fns.simplify({ simplifier: meshopt.MeshoptSimplifier, ratio: simplifyRatio, error: 0.01 }));
  }
  if (tex && sharpMod && fns.textureCompress) {
    steps.push(fns.textureCompress({ encoder: sharpMod.default ?? sharpMod, resize: [tex, tex], quality: 85 }));
  }
  if (fns.resample) steps.push(fns.resample());
  for (const s of steps) await doc.transform(s);
  // geometry compression
  if (useDraco && ext?.KHRDracoMeshCompression && fns.draco) { await doc.transform(fns.draco()); }
  else if (ext?.EXTMeshoptCompression && fns.meshopt && meshopt?.MeshoptEncoder) {
    await doc.transform(fns.meshopt({ encoder: meshopt.MeshoptEncoder, level: 'medium' }));
  }
}

const countTris = (doc) => doc.getRoot().listMeshes().reduce((n, m) =>
  n + m.listPrimitives().reduce((k, p) => k + ((p.getIndices()?.getCount() ?? p.getAttribute('POSITION')?.getCount() ?? 0) / 3), 0), 0);

// base (high): compress, resize to maxTex, no decimation
const base = await io.read(inFile);
const tris0 = Math.round(countTris(base));
await optimise(base, { tex: maxTex, simplifyRatio: 0 });
await io.write(outFile, base);
console.log(`[gltf-optimize] base → ${outFile}  (~${Math.round(countTris(base))} tris, was ~${tris0})`);

// medium LOD: decimate to ~45% and half the texture budget
if (makeLods) {
  const lod = await io.read(inFile);
  await optimise(lod, { tex: Math.max(256, Math.floor(maxTex / 2)), simplifyRatio: 0.45 });
  const lodFile = outFile.replace(/\.glb$/i, '.lod1.glb');
  await io.write(lodFile, lod);
  console.log(`[gltf-optimize] lod1 → ${lodFile}  (~${Math.round(countTris(lod))} tris)`);
  if (!fns?.simplify || !meshopt?.MeshoptSimplifier) console.log('  (note: meshoptimizer missing — lod1 is not actually decimated; install it for real LODs)');
}
