// Sight fan for the tactical map: how far a player's view cone reaches before a wall.
//
// The engine's detection cone has no range limit — it is cut by geometry. The map draws the same:
// rays inside the cone march across the walkable floor (the roadmap's corridors at their measured
// width plus every node's clearance — the same floor the nav-debug view paints) and stop where the
// floor ends, i.e. at a wall. Floors on another level (more than LEVEL_TOL away in height) are
// ignored, so a ray on A Site does not run along the catwalk above it.
//
// Pure module (no Pixi / DOM): runs under node --test. Cost: a uniform grid over the floor pieces,
// ~48 rays × ≤ 180 steps per fan, cached by the caller on a quantised (position, facing) key.
import type { Roadmap } from './navdebug.ts';
import type { Vec3 } from './nav.ts';

const CELL = 400;          // uu
const LEVEL_TOL = 320;     // uu: floors further up/down than this are another level
const MIN_HALF = 35;       // uu: the nav-debug floor's minimum half-width
const MAX_MISS = 2;        // consecutive off-floor steps tolerated (seams between corridor pieces)

interface Capsule { ax: number; ay: number; az: number; bx: number; by: number; bz: number; r2: number }

export interface WalkIndex {
  readonly cells: ReadonlyMap<string, readonly Capsule[]>;
}

const key = (cx: number, cy: number) => `${cx},${cy}`;

/** Grid of the walkable floor: every walk segment as a capsule, every node as a disc (zero-length capsule). */
export function buildWalkIndex(road: Roadmap): WalkIndex {
  const cells = new Map<string, Capsule[]>();
  const add = (c: Capsule, r: number) => {
    const x0 = Math.floor((Math.min(c.ax, c.bx) - r) / CELL), x1 = Math.floor((Math.max(c.ax, c.bx) + r) / CELL);
    const y0 = Math.floor((Math.min(c.ay, c.by) - r) / CELL), y1 = Math.floor((Math.max(c.ay, c.by) + r) / CELL);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = key(x, y); let l = cells.get(k); if (!l) { l = []; cells.set(k, l); } l.push(c);
    }
  };
  for (const s of road.segments) {
    if (s.kind !== 'walk') continue;
    const r = Math.max(MIN_HALF, s.halfWidth);
    add({ ax: s.a.x, ay: s.a.y, az: s.a.z, bx: s.b.x, by: s.b.y, bz: s.b.z, r2: r * r }, r);
  }
  for (const n of road.nodes) {
    if (n.clearance <= 0) continue;
    const p = n.pos;
    add({ ax: p.x, ay: p.y, az: p.z, bx: p.x, by: p.y, bz: p.z, r2: n.clearance * n.clearance }, n.clearance);
  }
  return { cells };
}

/** Is (x, y) on the floor at roughly height z? */
export function onFloor(idx: WalkIndex, x: number, y: number, z: number): boolean {
  const l = idx.cells.get(key(Math.floor(x / CELL), Math.floor(y / CELL)));
  if (!l) return false;
  for (const c of l) {
    const dx = c.bx - c.ax, dy = c.by - c.ay; const len2 = dx * dx + dy * dy;
    const u = len2 > 0 ? Math.max(0, Math.min(1, ((x - c.ax) * dx + (y - c.ay) * dy) / len2)) : 0;
    const px = c.ax + dx * u - x, py = c.ay + dy * u - y;
    if (px * px + py * py > c.r2) continue;
    const cz = c.az + (c.bz - c.az) * u;
    if (Math.abs(cz - z) <= LEVEL_TOL) return true;
  }
  return false;
}

export interface FanOptions { readonly rays?: number; readonly maxRange?: number; readonly step?: number; readonly maxMiss?: number; readonly startGrace?: number }

/**
 * Clip the straight line a→b at the first wall in the display's floor model, so a contact line drawn
 * between two bodies never crosses a wall on screen even when the engine's coarser line of sight
 * counted the enemy as seen through it. Returns the furthest point along a→b that sight reaches and
 * whether it reached b. Same floor model as the sight fans (minimap mask or roadmap floor).
 */
export function sightClip(
  floor: WalkIndex | FloorTest,
  a: Vec3,
  b: { x: number; y: number; z: number },
  opts: Pick<FanOptions, "step" | "maxMiss" | "startGrace"> = {},
): { x: number; y: number; clear: boolean } {
  const test: FloorTest = typeof floor === "function" ? floor : roadFloor(floor);
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: a.x, y: a.y, clear: true };
  const step = opts.step ?? 50, maxMiss = opts.maxMiss ?? MAX_MISS, grace = opts.startGrace ?? 0;
  const ux = dx / len, uy = dy / len;
  let last = 0, miss = 0;
  for (let d = step; d <= len; d += step) {
    const t = d / len;
    const z = a.z + (b.z - a.z) * t;
    if (test(a.x + ux * d, a.y + uy * d, z)) { last = d; miss = 0; }
    else if (d > grace && ++miss > maxMiss) return { x: a.x + ux * last, y: a.y + uy * last, clear: false };
  }
  return { x: b.x, y: b.y, clear: true };
}

/** Floor test used by the fan: (x, y, z) in game units → can sight pass here? */
export type FloorTest = (x: number, y: number, z: number) => boolean;

/** The roadmap floor as a FloorTest (fallback when no minimap mask is available). */
export const roadFloor = (idx: WalkIndex): FloorTest => (x, y, z) => onFloor(idx, x, y, z);

/**
 * Sight mask from the official minimap image: opaque, non-white pixels are open floor; transparent
 * pixels (outside the walls) and the white wall / box outlines block. `transform` maps game → [0,1]
 * minimap space (minimapX = gameY·xMul + xAdd, minimapY = gameX·yMul + yAdd).
 */
export interface MinimapMask { readonly size: number; readonly open: Uint8Array }
export interface MinimapTransform { readonly xMultiplier: number; readonly yMultiplier: number; readonly xScalarToAdd: number; readonly yScalarToAdd: number }

export function maskFromRgba(rgba: Uint8ClampedArray | Uint8Array, size: number): MinimapMask {
  const open = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!, a = rgba[i * 4 + 3]!;
    open[i] = a >= 200 && (r + g + b) / 3 < 200 ? 1 : 0;
  }
  return { size, open };
}

export function maskFloor(mask: MinimapMask, t: MinimapTransform): FloorTest {
  const n = mask.size;
  return (x, y) => {
    const u = y * t.xMultiplier + t.xScalarToAdd, v = x * t.yMultiplier + t.yScalarToAdd;
    const px = Math.floor(u * n), py = Math.floor(v * n);
    if (px < 0 || py < 0 || px >= n || py >= n) return false;
    return mask.open[py * n + px] === 1;
  };
}

/** Game units per minimap pixel (for a step that cannot jump over a 2-px wall outline). */
export const unitsPerPixel = (mask: MinimapMask, t: MinimapTransform): number => 1 / (Math.abs(t.xMultiplier) * mask.size);

/**
 * Endpoints of the sight fan from `origin` facing `facingRad` (game plane), half-angle `halfFov`:
 * one point per ray where the floor ends (or maxRange). Ordered from facing − halfFov to + halfFov.
 */
export function sightFan(floor: WalkIndex | FloorTest, origin: Vec3, facingRad: number, halfFov: number, opts: FanOptions = {}): Array<{ x: number; y: number }> {
  const test: FloorTest = typeof floor === 'function' ? floor : roadFloor(floor);
  const rays = opts.rays ?? 48, maxRange = opts.maxRange ?? 9000, step = opts.step ?? 50, maxMiss = opts.maxMiss ?? MAX_MISS, grace = opts.startGrace ?? 0;
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= rays; i++) {
    const a = facingRad - halfFov + (2 * halfFov * i) / rays;
    const cx = Math.cos(a), cy = Math.sin(a);
    let last = 0, miss = 0;
    for (let d = step; d <= maxRange; d += step) {
      if (test(origin.x + cx * d, origin.y + cy * d, origin.z)) { last = d; miss = 0; }
      else if (d > grace && ++miss > maxMiss) break;
    }
    out.push({ x: origin.x + cx * last, y: origin.y + cy * last });
  }
  return out;
}
