# Handoff — team-cam 3D model asset pipeline (branch `claude/pv4-models`)

Scope: the renderer only (`apps/desktop`). Nothing here touches the simulator (`packages/*`). Session K
(models) owns agents / weapons / spike / ability props; session L (`claude/pv4-map-visuals`) owns map
mesh, map materials/colour and lighting (`MAP_LIGHTING`, `applyMapLighting`). K does not edit L's areas.

## Decision context (2026-11-30)

The user asked to raise model quality and allowed Kingdom Archives (KA) assets. **But VALORANT agents,
weapons, spike and maps are Riot copyright**; a datamining archive hosting them does not license them,
and a non-commercial demo does not cure copyright. So **we do not scrape KA or bake Riot assets into the
app.** Instead:

- **Default stays the original procedural models** (`models.ts`) — the app is fully playable with no
  external assets (fallback).
- **A pluggable pipeline** lets the user drop in **models they have verified the rights to** (CC0/CC-BY
  etc.), mapped to game-data agent ids / weapon classes / props.

See `docs/LICENSE_AUDIT.md` §2.0c.

## What's in (default-on, renderer only, no flag)

- **`models-registry.ts`** (pure, no three.js): parses `assets/models/manifest.json`, validates every
  entry's licence (allowlist) + provenance, and resolves each agent/weapon/prop to either an external
  glTF file or the procedural fallback, per graphics quality. Defensive parsing: a malformed manifest
  can only drop entries, never crash. 6 unit tests (`test/matchday/models-registry.test.ts`).
- **Quality tiers** (`GraphicsQuality` low|medium|high): low = 3D off; medium = external `lod1` or
  procedural "medium"; high = external base or procedural "high". Matches `docs/handoff/lowspec.md`.
- **`scripts/fetch-models.mjs`**: reads a user-curated `assets/models/sources.json` (explicit URLs +
  licences — NOT a crawler), refuses non-allowed licences, downloads to `assets/models/` (gitignored),
  writes `manifest.json`. `--optimize` runs each file through the optimiser.
- **`scripts/gltf-optimize.mjs`**: `@gltf-transform`-based dedup/weld/prune + texture resize +
  meshopt/draco + a decimated `lod1` for the medium tier. Optional deps, lazy-loaded; degrades
  gracefully when a dep is missing (no build/CI risk — not added to package.json).
- **External loader + retarget hooks** (`models-external.ts`): see below.

## Graphics quality → source

| quality | operator / weapon / prop |
|---|---|
| low | 3D off (2D cams, 30 fps) — registry not consulted |
| medium | external `lods[0]` if present, else procedural **medium** (current detail) |
| high | external base file if present, else procedural **high** (added detail) |

## Licensing rules (enforced)

- Allowed licences: `CC0-1.0, CC-BY-4.0, CC-BY-3.0, CC-BY-SA-4.0, CC-BY-SA-3.0, MIT, Apache-2.0`
  (`ALLOWED_LICENCES`). Anything else is refused at fetch and dropped at load.
- Committed: scripts, registry, manifest **schema**, `assets/models/README.md`,
  `sources.example.json`. **Never committed:** model binaries, textures, generated `manifest.json`,
  user `sources.json` (all gitignored).

## Unfinished / next steps

1. **External humanoid retarget is wired but unverified end-to-end** — no licensed test asset was
   available in this environment. `models-external.ts` applies our AnimState to an external skeleton via
   the manifest `retarget.bones` map (and can play named glTF clips); the fallback path (procedural) is
   what the tests exercise. Validate against a real CC0 rigged character before relying on external
   agents; expect to tune `scale`/`yawDeg`/bone names per asset.
2. **Live quality switching** rebuilds the figure pool; today the quality is read once at cam-stage
   construction. Add a setter if the settings screen should switch 3D detail without a match reload.
3. **Map meshes** stay with session L. If KA-sourced map models ever come up, the same licence rule
   applies — hand any findings to L, don't integrate here.
4. **Optimiser deps** are not in package.json (native builds risk the low-spec/CI gate). Document-only
   install; CI runs the pipeline's graceful-degradation path.

## Numbers

See `docs/WORK_HISTORY.md` / the perf section of this branch's report for medium/high frame-time and
draw-call measurements vs the baseline procedural operators (incl. a 4× CPU-throttle "low-spec" row).
