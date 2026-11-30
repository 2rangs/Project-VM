# Team-cam 3D models (external assets)

The team cams in the match screen render **original, procedurally-built models** by default
(`src/renderer/screens/matchday/models.ts`): role-shaped operators, a 12-class weapon family, a spike
device and smoke/wall/area/flash/orb props. Nothing is required here for the app to run.

This folder is an **optional** drop-in point for higher-quality external glTF models, wired through
`models-registry.ts`. Binaries are **gitignored** — only this README and `sources.example.json` are
committed (like the player-card pipeline).

## How it works

1. Copy `sources.example.json` → `sources.json` and list models you have **verified the rights to
   reuse** (CC0 / CC-BY / … ). Each entry names its own `licence` and `source`.
2. `node scripts/fetch-models.mjs [--optimize]` downloads them here and writes `manifest.json`.
3. On the next run the cams load an external model where the manifest has one, and fall back to the
   procedural model everywhere else. Graphics quality picks the file: **high** = base, **medium** =
   `lod1`, **low** = 3D off (procedural never even built).

## Licensing — read before adding anything

- Only the allowed licences are accepted (see `ALLOWED_LICENCES` in `models-registry.ts`); the fetch
  script **refuses** anything else and drops it, so the demo only ever carries assets we may use.
- **Do not add Riot/VALORANT or other copyrighted game assets.** A third-party archive hosting a
  ripped model does not license it to us; "non-commercial demo" does not cure copyright. Use original
  or properly-licensed models (e.g. CC0 from Quaternius / Kenney, or Sketchfab / Poly Haven entries
  whose licence you have checked), and keep CC-BY attribution lines in the `attribution` field.
- Every licence used is recorded in `manifest.json` and should be mirrored in
  `docs/LICENSE_AUDIT.md`.

## Optimisation

`scripts/gltf-optimize.mjs` (used by `fetch-models.mjs --optimize`) runs dedup/weld/prune, resizes
textures, applies meshopt/draco compression and emits a decimated `lod1` for the medium tier. Install
its optional deps for the full pipeline:

```
npm i -D @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp draco3dgltf
```
