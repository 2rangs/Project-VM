// sim-perf: the accelerated `locate` / `locateInZone` (flattened cell candidates, axis-gap pruning before
// Math.hypot) must answer EXACTLY as the original nested-loop scans did — the round engine's results
// depend on every snapped node. The reference below is the pre-optimisation algorithm, rebuilt from
// the public API (a node belongs to hash cell floor(x/300), floor(y/300)), checked on every map.
import { describe, expect, it } from "vitest";
import { MAP_IDS, loadMap, type Vec3 } from "../src/index.js";

const GRID = 300, FLOOR_BAND = 160;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("sim-perf: locate / locateInZone are byte-identical to the reference scan", () => {
  for (const id of MAP_IDS) {
    it(id, () => {
      const nav = loadMap(id).nav;
      if (!nav) return;
      const pos = Array.from({ length: nav.nodeCount }, (_, i) => nav.nodePosition(i));
      const cell = pos.map((p) => [Math.floor(p.x / GRID), Math.floor(p.y / GRID)] as const);
      const refLocate = (p: { x: number; y: number; z?: number }, maxDist: number): number | null => {
        const hasZ = typeof p.z === "number";
        const r = Math.ceil(maxDist / GRID);
        const cx = Math.floor(p.x / GRID), cy = Math.floor(p.y / GRID);
        let best = -1, bestScore = Infinity;
        for (let i = 0; i < pos.length; i++) {
          const [ix, iy] = cell[i]!;
          if (ix < cx - r || ix > cx + r || iy < cy - r || iy > cy + r) continue;
          const d = Math.hypot(pos[i]!.x - p.x, pos[i]!.y - p.y);
          if (d > maxDist) continue;
          const dz = hasZ ? Math.abs(pos[i]!.z - p.z!) : 0;
          const score = d + (dz > FLOOR_BAND ? 4 * dz : dz * 0.5);
          if (score < bestScore || (score === bestScore && i < best)) { bestScore = score; best = i; }
        }
        return best < 0 ? null : best;
      };
      const refInZone = (p: Vec3, zone: string, maxDist: number): number | null => {
        let best = -1, bestScore = Infinity;
        for (const i of nav.zoneNodes(zone)) {
          const d = Math.hypot(pos[i]!.x - p.x, pos[i]!.y - p.y);
          if (d > maxDist) continue;
          const dz = Math.abs(pos[i]!.z - p.z);
          const score = d + (dz > FLOOR_BAND ? 4 * dz : dz * 0.5);
          if (score < bestScore) { bestScore = score; best = i; }
        }
        return best >= 0 ? best : refLocate(p, 450);
      };
      const rnd = mulberry32(0x51ed + id.length);
      let mismatches = 0;
      for (let k = 0; k < 2500; k++) {
        const base = pos[Math.floor(rnd() * pos.length)]!;
        const spread = k % 3 === 0 ? 900 : k % 3 === 1 ? 250 : 5;
        const p = { x: base.x + (rnd() - 0.5) * spread, y: base.y + (rnd() - 0.5) * spread, z: base.z + (rnd() - 0.5) * (k % 2 ? 600 : 40) };
        // exact ties: a point equidistant from grid-aligned nodes
        if (k % 50 === 0) { p.x = base.x; p.y = base.y; p.z = base.z; }
        for (const maxDist of [450, 700, 1050]) {
          if (nav.locate(p, maxDist) !== refLocate(p, maxDist)) mismatches++;
        }
        if (nav.locate({ x: p.x, y: p.y }) !== refLocate({ x: p.x, y: p.y }, 450)) mismatches++;
        const zone = nav.nodeZone(Math.floor(rnd() * pos.length));
        if (nav.locateInZone(p, zone) !== refInZone(p, zone, 700)) mismatches++;
        if (nav.locateInZone(p, nav.nodeZone(nav.locate(base) ?? 0)) !== refInZone(p, nav.nodeZone(nav.locate(base) ?? 0), 700)) mismatches++;
      }
      expect(mismatches).toBe(0);
    });
  }
});
