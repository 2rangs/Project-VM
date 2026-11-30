// Per-map visual identity DATA — daylight presets and surface palettes — with NO three.js dependency,
// so the 2D tactical stage (Pixi) can read the palette without pulling three into the low-graphics
// bundle. The three.js side (applyMapLighting) lives in ./map-visuals.ts and re-exports all of this.
//
// These are OUR OWN stylised palettes, chosen to fit each map's setting (city / climate / time of day)
// and to keep zones and surfaces readable for a director — not a reproduction of the game's art. The
// per-map reasoning is in docs/handoff/map-visuals.md (warm limestone + copper-teal for Ascent's
// Venice, snow + orange for Icebox's arctic yard, LA golden hour for Sunset, cold void blue for Abyss).

// ── daylight ───────────────────────────────────────────────────────────────────────────────────

/** Light for one map: a sky/ground hemisphere, one sun (casts the single static shadow), haze. */
export interface MapLighting {
  readonly sky: number; readonly ground: number; readonly hemi: number;
  readonly sunColor: number; readonly sun: number;
  /** Sun direction: azimuth from scene +X toward +Z, elevation above the horizon (degrees). */
  readonly azimuthDeg: number; readonly elevationDeg: number;
  readonly fog: number; readonly fogNear: number; readonly fogFar: number;
  /** Clear colour behind the mesh (the sky). */
  readonly clear: number;
  readonly exposure: number;
}

/**
 * Daylight per map, matched to the real location and official map splash:
 * sun direction/height by time of day, sky & haze by climate, exposure by how bright the scene reads.
 * Tuned to look right on both the vertex-coloured mesh and the palette blockout.
 */
export const MAP_LIGHTING: Readonly<Record<string, MapLighting>> = {
  // Venice, late morning — clear blue sky, warm sun on cream limestone, teal copper domes.
  ascent:   { sky: 0xbfdcf5, ground: 0x7a6342, hemi: 1.1, sunColor: 0xffe6c2, sun: 2.6, azimuthDeg: 140, elevationDeg: 52, fog: 0xaecadb, fogNear: 40, fogFar: 175, clear: 0xaecadb, exposure: 1.02 },
  // Rabat, Morocco, high midday — bright, dusty warm haze over sandstone.
  bind:     { sky: 0xf0dcb4, ground: 0x7a5a36, hemi: 1.05, sunColor: 0xffd79e, sun: 2.9, azimuthDeg: 125, elevationDeg: 64, fog: 0xdcc39c, fogNear: 45, fogFar: 185, clear: 0xddc49e, exposure: 1.03 },
  // Bhutan monastery, high-altitude overcast — soft diffuse light, cool stone, ochre temple wood.
  haven:    { sky: 0xd4e2ea, ground: 0x6a5a44, hemi: 1.35, sunColor: 0xffeccf, sun: 1.8, azimuthDeg: 205, elevationDeg: 50, fog: 0xc0d0d8, fogNear: 42, fogFar: 180, clear: 0xbfd0d9, exposure: 1.0 },
  // Tokyo, overcast afternoon — cool concrete, Kingdom teal neon, low flat sun.
  split:    { sky: 0xc4d2e4, ground: 0x45474f, hemi: 1.3, sunColor: 0xffe0c6, sun: 1.7, azimuthDeg: 35, elevationDeg: 36, fog: 0x9fb0c6, fogNear: 32, fogFar: 150, clear: 0x9db0c8, exposure: 1.0 },
  // Arctic Russia shipping yard — cold flat overcast, snow and orange containers.
  icebox:   { sky: 0xe4f0ff, ground: 0x8793a2, hemi: 1.45, sunColor: 0xeef4ff, sun: 1.6, azimuthDeg: 250, elevationDeg: 26, fog: 0xd2e2f2, fogNear: 30, fogFar: 150, clear: 0xd2e2f2, exposure: 0.95 },
  // Caribbean island fort — strong tropical midday, bright sand, turquoise sea, long open sightlines.
  breeze:   { sky: 0xbfeaff, ground: 0x8c7a56, hemi: 1.1, sunColor: 0xfff6de, sun: 3.0, azimuthDeg: 100, elevationDeg: 68, fog: 0xa8daf0, fogNear: 55, fogFar: 220, clear: 0xa0d6f0, exposure: 1.02 },
  // New Mexico desert research site — harsh dry daylight, warm rock vs cool facility concrete.
  fracture: { sky: 0xedd4ac, ground: 0x6a4e34, hemi: 1.05, sunColor: 0xffcf94, sun: 2.7, azimuthDeg: 305, elevationDeg: 38, fog: 0xd6ba94, fogNear: 38, fogFar: 170, clear: 0xd6ba94, exposure: 1.02 },
  // Lisbon, submerged domed city — cool blue-green diffuse "underwater" light, soft and low-contrast.
  pearl:    { sky: 0x9fd2d8, ground: 0x2e4c50, hemi: 1.4, sunColor: 0xcdeef2, sun: 1.5, azimuthDeg: 180, elevationDeg: 70, fog: 0x79b4bc, fogNear: 26, fogFar: 125, clear: 0x72aeb6, exposure: 1.04 },
  // Western Ghats, India — humid jungle temple, warm diffuse light, green moss and laterite stone.
  lotus:    { sky: 0xd2e4cc, ground: 0x565638, hemi: 1.25, sunColor: 0xffe9c2, sun: 2.1, azimuthDeg: 65, elevationDeg: 46, fog: 0xb4ccb4, fogNear: 34, fogFar: 150, clear: 0xb0c8b2, exposure: 1.0 },
  // Los Angeles golden hour — low warm sun (long shadows), orange/pink sky, on stucco.
  sunset:   { sky: 0xffd0a8, ground: 0x6a4838, hemi: 1.1, sunColor: 0xffb070, sun: 2.9, azimuthDeg: 285, elevationDeg: 18, fog: 0xefb896, fogNear: 34, fogFar: 165, clear: 0xf4ba94, exposure: 1.02 },
  // Floating void facility — night/void, cold dark blue-grey, cyan rim, low exposure, no real sky.
  abyss:    { sky: 0x9fb2cc, ground: 0x18202c, hemi: 1.2, sunColor: 0xcdddf2, sun: 1.8, azimuthDeg: 215, elevationDeg: 54, fog: 0x3a4658, fogNear: 22, fogFar: 120, clear: 0x1a222e, exposure: 0.95 },
};

export const lightingFor = (mapId: string): MapLighting => MAP_LIGHTING[mapId.toLowerCase()] ?? MAP_LIGHTING.ascent!;

// ── surface palette ──────────────────────────────────────────────────────────────────────────

/**
 * Surface colours for one map. The blockout paints its floors/walls/sites straight from this (it has
 * no albedo); the real mesh keeps its own vertex colours and only takes `meshTint` as a multiply so
 * its palette drifts toward the map's real hue without flattening its detail. The 2D tactical stage
 * reads `room` / `site` to tint its schematic fallback.
 *
 * Indoor vs outdoor is a BAKED colour split (no second real-time light): zones whose callout reads as
 * interior (`isIndoorZone`) get the darker/warmer `*Indoor` variants, as do the connecting corridors.
 */
export interface MapPalette {
  /** Outdoor room floor. */ readonly room: number;
  /** Interior room floor (under roof / enclosed): darker, slightly warmer or cooler per map. */ readonly roomIndoor: number;
  /** Corridor floor (always treated as interior connective space). */ readonly corridor: number;
  /** Wall slab, outdoor. */ readonly wall: number;
  /** Wall slab, interior. */ readonly wallIndoor: number;
  /** Wall-top edge line. */ readonly edge: number;
  /** Ground plane under the whole map (void/earth/water). */ readonly ground: number;
  /** Plant-site floor tint — kept bright and high-contrast so sites stay readable. */ readonly site: number;
  /** Non-site zone label ink. */ readonly label: number;
  /** Multiply laid over the real mesh's vertex colours (≈white = neutral). */ readonly meshTint: number;
}

export const MAP_PALETTE: Readonly<Record<string, MapPalette>> = {
  ascent:   { room: 0xb9a884, roomIndoor: 0x8d7c60, corridor: 0x7d6e55, wall: 0xa89372, wallIndoor: 0x6f5f49, edge: 0x58b0a0, ground: 0x484134, site: 0x3fbfae, label: 0xf0e6d2, meshTint: 0xfff3df },
  bind:     { room: 0xc6a878, roomIndoor: 0x9a7e54, corridor: 0x87704c, wall: 0xb89462, wallIndoor: 0x7b6142, edge: 0x4fb6a6, ground: 0x574428, site: 0xe6b24e, label: 0xf2e4c8, meshTint: 0xfff0d8 },
  haven:    { room: 0xa89a7e, roomIndoor: 0x7c6e54, corridor: 0x6c6046, wall: 0x9c7a52, wallIndoor: 0x684f34, edge: 0xc8503c, ground: 0x4a4230, site: 0xde8a3c, label: 0xf0e2c6, meshTint: 0xfdeedd },
  split:    { room: 0x8c929c, roomIndoor: 0x656b76, corridor: 0x595f6a, wall: 0x767c87, wallIndoor: 0x545a64, edge: 0x33d6c8, ground: 0x383d46, site: 0x2fd4cf, label: 0xe6ecf2, meshTint: 0xeef2f8 },
  icebox:   { room: 0xc6d2dc, roomIndoor: 0x97a3b0, corridor: 0x84909d, wall: 0xb0bcc8, wallIndoor: 0x7d8996, edge: 0xff8a3c, ground: 0x586470, site: 0xff9a46, label: 0xeef4fa, meshTint: 0xf0f6ff },
  breeze:   { room: 0xd8c48c, roomIndoor: 0xa69266, corridor: 0x948050, wall: 0xcab48a, wallIndoor: 0x8d7950, edge: 0x2fc4c4, ground: 0x685a38, site: 0x2fcfc4, label: 0xf4ead0, meshTint: 0xfff6e0 },
  fracture: { room: 0xbfa072, roomIndoor: 0x87877f, corridor: 0x6c675c, wall: 0xa98a5c, wallIndoor: 0x72746d, edge: 0x7ad44a, ground: 0x534530, site: 0xe68a3a, label: 0xeee2cc, meshTint: 0xfdeedc },
  pearl:    { room: 0x6fa6ac, roomIndoor: 0x4d767c, corridor: 0x42686e, wall: 0x5f9298, wallIndoor: 0x416266, edge: 0x8fdfe4, ground: 0x2c484c, site: 0xf2a062, label: 0xdcf0f2, meshTint: 0xe2f4f6 },
  lotus:    { room: 0x8a9a62, roomIndoor: 0x686844, corridor: 0x5a5a3a, wall: 0x9c6a4a, wallIndoor: 0x6c4832, edge: 0x8ac84a, ground: 0x3e3e28, site: 0xc87c3a, label: 0xe8eccc, meshTint: 0xf6f0dc },
  sunset:   { room: 0xd6a878, roomIndoor: 0x9e7856, corridor: 0x8a684a, wall: 0xc89468, wallIndoor: 0x8e6546, edge: 0xff9a5c, ground: 0x5a4234, site: 0xffab54, label: 0xf6e2cc, meshTint: 0xffe8c8 },
  abyss:    { room: 0x3c4656, roomIndoor: 0x2a313d, corridor: 0x242a33, wall: 0x46505f, wallIndoor: 0x2e363d, edge: 0x3fb6c6, ground: 0x10151d, site: 0x3fc6d6, label: 0xcfe0ea, meshTint: 0xdfeaf2 },
};

export const paletteFor = (mapId: string): MapPalette => MAP_PALETTE[mapId.toLowerCase()] ?? MAP_PALETTE.ascent!;

/**
 * Whether a zone's callout reads as INTERIOR (under a roof / enclosed) rather than open sky. Used to
 * bake the indoor palette on the blockout. Keyword match on the callout name — deliberately generous,
 * since on a schematic a wrong call only shifts a floor tone, never gameplay.
 */
const INDOOR_RE = /\b(market|hall|lobby|kitchen|garage|warehouse|storage|vault|basement|cave|tube|tunnel|hut|house|boat|ship|cargo|container|yard|shop|bath|spa|salon|temple|undercity|under|rafter|office|gallery|library|archive|vent|sewer|generator|server|lab|bay|cubby|pit|den|courtyard|nest|aquarium|tank|tower)\b/i;
export function isIndoorZone(name: string): boolean { return INDOOR_RE.test(name); }
