# Handoff — in-game maps on the team cams + cam-wall performance (branch `claude/pv7-ingame-maps`)

## What changed
- **In-game map path** (`src/renderer/screens/matchday/ingame-map3d.ts`): the team cams now draw a map in
  open-aim's layout (github.com/unkwsr/open-aim, MIT code; the map files themselves are game-derived and are
  **never committed**): textured GLB (meshopt + KTX2/basis + zstd BC7) + baked lightmaps (packed irradiance with a
  shared exponent in alpha, L1 SH for direction) + the collision "pawn" walk mesh.
  - Shading re-implements open-aim's: colour = albedo × irradiance/π (no real-time light on the map).
  - Frame bridge: ours = R·open-aim with R a +90° turn about y (`ours.x=-oa.z, ours.y=oa.y, ours.z=oa.x`).
  - ~7k nodes merged per (material, lit, 40 m cell); small props (<1.6 m) in 16 m buckets, hidden beyond 28 m
    per monitor (`cullDetail` in CamStage3D). Floors are ray-cast on the walk mesh, not the 2.3M-tri render mesh.
  - Lookup (main IPC `mapInGame`): `PV_INGAME_MAPS_DIR`, else `~/ProjectV-assets/open-aim/maps`, else a clone at
    `~/ProjectV-assets/open-aim/repo/app/site/aim-maps`. `PV_INGAME_MAPS=0` disables. Covered: ascent, bind
    (duality), haven (triad), split (bonsai), icebox (port), pearl (pitt), lotus (jam), sunset (juliett). breeze /
    fracture / abyss fall back to the vertex-coloured GLB, then the blockout.
  - CSP `connect-src` now allows `data:`/`blob:` (glTF embedded images and the basis transcoder).
- **Cam-wall performance**: wall redraws capped at 60/s; the biggest monitor redraws every frame, the small ones
  take turns (2 per frame) on a `preserveDrawingBuffer` canvas; a layout/follow change redraws all; a dead
  monitor's region is wiped. Measured (M-series Mac, high, 5 monitors, 6 s playing): in-game map 16.8 → 7.3 ms
  CPU per wall frame (2,431 → ~1,150 draws), steady 60 fps; vertex-coloured mesh 4.3 ms.
- **Unnatural bits fixed**: blockout callout sprites ("A MAIN" floating in the sky) hidden on a real map; name tags
  over heads shrunk to a small line; the win-probability strip no longer covers the top monitors in cam mode.
- **Models set up once**: full pack imported into `apps/desktop/assets/user-models/pack.json` (gitignored), and
  `~/Library/Application Support/@pv/desktop/mods/models` symlinks to it so every checkout/worktree finds it.
  The start menu warms the pack in the background so a match never waits on it.

## Not done / next
- Ability visuals (smoke etc.) still use our procedural props; open-aim's smoke/flash constants are in
  docs/research/OPEN_AIM_DEEP.md §6.
- Sky is a flat clear colour; open-aim builds a sky env per map (`*.lights.json`).
