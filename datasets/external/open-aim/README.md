# datasets/external/open-aim

Pre-aim / hold / retake drill positions from **open-aim (openVaim)**, converted to
Project V's coordinate system (Unreal uu) and zone ids. **Analysis input only** — no
engine code reads this, and it is not loaded at runtime.

## Source & license

- Repository: <https://github.com/unkwsr/open-aim>
- License: **MIT**, © 2026 unkwsr.
- The MIT license explicitly covers the repository **code and the `scenarios/` drill
  files** that this data is derived from. It does **not** cover open-aim's bundled game
  files (`app/site/`, `base/`, `site_meta.json` — the extracted VALORANT maps/textures).
  This importer never reads or redistributes those.
- Attribution: *Pre-aim positions derived from open-aim scenarios by unkwsr (MIT).*

We do **not** vendor open-aim's raw scenario JSON. Only the derived, converted data
below is committed. Regenerate from a local clone:

```bash
git clone https://github.com/unkwsr/open-aim /tmp/open-aim
python3 -I tools/open-aim-import/import_open_aim.py /tmp/open-aim .
```

## What open-aim is

An MIT aim-trainer (desktop + web). On each real map it ships hand-placed drills: you
walk a route and clear the angles, hold a site, or retake. The enemy spawn points are
placed **by hand at the angles players actually check** — i.e. real pre-aim / hold /
post-plant positions, not derived from visibility. That is the complement to our own
`holdSpots`/`plantSpots`, which are *derived* from the nav sight/exposure tables.

## Files

- `index.json` — source/license, conversion formula, per-map counts, conversion-error
  verification.
- `maps/<map>.json` — one record per in-scope scenario:
  - `playerRole` — `attacker` (enemies = **defender holds**), `retaker` (enemies =
    **post-plant holders**), or `defender-hold` (enemies = attacker peekers).
  - `player` — `{uu, zone, yawRad}` the human's start.
  - `enemies[]` — `{label, uu:[x,y,z], zone, zoneDistM, bearingDeg, rangeM}`. `bearingDeg`
    is the map-frame bearing from the player to the enemy (the pre-aim direction);
    `rangeM` the planar distance.
  - `difficulties`, `playCount`, `endsOnDeath`.

## Coordinate conversion

open-aim world coordinates are **uu / 100 (metres) with an axis swap**. Converted through
the shared valorant-api minimap UV so the result is patch-robust:

```
uu.x = (worldZ*scaleV + offsetV - yScalarToAdd) / yMultiplier
uu.y = (worldX*scaleU + offsetU - xScalarToAdd) / xMultiplier
uu.z =  worldY * 100
```

`scaleU/V`, `offsetU/V` from open-aim's `<code>.minimap.json`; the `*Multiplier` /
`*ScalarToAdd` from `datasets/spatial/<map>/coordinate-system.json`.

**Verification** (nearest valorant-api callout): 8 of 9 maps convert to **< 1 cm** mean
error. Pearl shows ~8.7 m because open-aim's Pearl minimap carries only 7 coarse region
markers (not the 26 fine callouts), so the nearest-neighbour check is under-powered;
Pearl's spawn points land at the same per-zone distance as every other map, so the
conversion itself is sound.

## Map coverage

9 of 11 open-aim maps map onto ours (via internal codename → our id): `ascent, bonsai→split,
duality→bind, jam→lotus, juliett→sunset, pitt→pearl, port→icebox, triad→haven,
infinity→abyss`. open-aim's **Corrode** (`rook`) and **Summit** (`plummet`) have no Project V
counterpart and are skipped. Our **Breeze** / **Fracture** have no open-aim drills.

Zones are assigned by nearest navgraph zone **centroid** — region-level, not a precise
in-zone solve. `zoneDistM` records the residual.
