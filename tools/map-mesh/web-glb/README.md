# web-glb — shrink the map GLBs for web/app delivery (Node, no Blender)

The team cams read an optional real map mesh from the user's disk
(`~/ProjectV-assets/maps/glb/<map>.glb`): vertex-coloured, **no textures**, ~390k tris,
**16–19 MB each**. This tool makes those smaller for shipping, entirely in Node — this cloud
container and CI have **no Blender and no GLBs**, so it is built and smoke-tested against a
synthetic mesh; run it against the real maps on the machine that has them.

> **Never commit the GLBs** (input or output) — map binaries stay outside git
> (`docs/LICENSE_AUDIT.md` §2.0b, `docs/HANDOFF.md` §6). The local `.gitignore` here enforces that.

## Use

```bash
cd tools/map-mesh/web-glb
npm install                        # @gltf-transform + meshoptimizer (gitignored)

# quantized-only — smaller, and today's app loader (assets.ts / CamStage3D) reads it as-is:
node optimize.mjs ~/ProjectV-assets/maps/glb/ascent.glb out/ascent.web.glb --no-simplify --no-meshopt

# full — Meshopt compression + decimation to 60% of the triangles (needs loader wiring, see below):
node optimize.mjs ~/ProjectV-assets/maps/glb/ascent.glb out/ascent.web.glb --ratio 0.6 --error 0.01
```

Flags: `--ratio <0..1>` decimation target (coarser LOD), `--error <m>` max simplify error,
`--no-simplify` keep every triangle, `--no-meshopt` skip Meshopt compression. Prints a JSON line
with `bytesIn`/`bytesOut`/`ratio`/`triangles`.

## What it does (in order)
`prune` → `dedup` → `weld` (merge coincident verts) → `simplify` (meshoptimizer decimation, optional)
→ `quantize` (KHR_mesh_quantization) → `EXT_meshopt_compression` (optional).

On the synthetic smoke mesh: quantize-only ≈ **0.46×**, meshopt + 0.5 decimation ≈ **0.09×**.
Expect the real maps to land roughly: quantize-only **~7–9 MB**, meshopt+simplify **~2–3 MB**.

## Loader note (important)
`EXT_meshopt_compression` needs three's `MeshoptDecoder` registered on the `GLTFLoader`. The app's
loaders (`apps/desktop/src/renderer/screens/matchday/assets.ts` and `CamStage3D.setMapGlb`) do **not**
register it today, so a Meshopt GLB will fail to parse and fall back to the blockout. Two paths:
1. **Ship quantized-only** (`--no-meshopt`): the current loader reads KHR_mesh_quantization natively —
   ~2× smaller with zero loader change. Simplest.
2. **Wire MeshoptDecoder**: `loader.setMeshoptDecoder(MeshoptDecoder)` from
   `three/examples/jsm/libs/meshopt_decoder.module.js` in both loaders, then ship the full output.

Decimation (`--ratio < 1`) changes geometry, so if you ship a simplified mesh re-check the roadmap
alignment (`tools/map-mesh/align/landmark_check.py` and the ground-probe agreement in
`docs/MODELS_AND_MAP_MESHES.md`); keep `--no-simplify` to leave geometry untouched.

## Verify
```bash
node test-smoke.mjs   # builds a synthetic vertex-coloured GLB, optimises it, asserts smaller + valid
```
