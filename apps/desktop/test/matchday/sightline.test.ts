// Sight fan runs along the walkable floor and stops at its edge (a wall), on the same level only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWalkIndex, onFloor, sightClip, sightFan } from '../../src/renderer/matchday/sightline.ts';
import type { Roadmap } from '../../src/renderer/matchday/navdebug.ts';

const seg = (ax: number, ay: number, bx: number, by: number, hw: number, z = 0) =>
  ({ a: { x: ax, y: ay, z }, b: { x: bx, y: by, z }, halfWidth: hw, kind: 'walk' as const });
// an L-shaped corridor: 0..3000 along +x, then up +y from x=3000; plus a catwalk 600 above along +x
const road: Roadmap = {
  nodes: [], zones: [], connectedZones: 0,
  segments: [seg(0, 0, 3000, 0, 200), seg(3000, 0, 3000, 2000, 200), seg(0, 0, 6000, 0, 200, 600)],
};

test('onFloor respects width and level', () => {
  const idx = buildWalkIndex(road);
  assert.ok(onFloor(idx, 1500, 0, 0));
  assert.ok(onFloor(idx, 1500, 150, 0));
  assert.ok(!onFloor(idx, 1500, 400, 0));
  assert.ok(!onFloor(idx, 4500, 0, 0), 'the catwalk above is another level');
  assert.ok(onFloor(idx, 4500, 0, 600));
});

test('sightClip: a contact line down the open corridor reaches the target; one across the wall is clipped', () => {
  const idx = buildWalkIndex(road);
  // along the open corridor: both bodies on the floor, clear line
  const clear = sightClip(idx, { x: 200, y: 0, z: 0 }, { x: 2800, y: 0, z: 0 });
  assert.ok(clear.clear, 'open corridor line reaches the target');
  assert.equal(clear.x, 2800);
  // across the wall (y jumps off the corridor into the void): clipped before the target
  const blocked = sightClip(idx, { x: 1500, y: 0, z: 0 }, { x: 1500, y: 1500, z: 0 });
  assert.ok(!blocked.clear, 'a line leaving the floor is clipped');
  assert.ok(blocked.y < 500, `stops near the corridor edge, got ${blocked.y}`);
});

test('a ray down the corridor reaches the far wall, far past the old fixed radius', () => {
  const idx = buildWalkIndex(road);
  const fan = sightFan(idx, { x: 100, y: 0, z: 0 }, 0, 0.01, { rays: 2 });
  const mid = fan[1]!;
  assert.ok(mid.x > 3000 && mid.x <= 3250, `stops at the corridor's end wall, got ${mid.x}`);
});

test('rays into a wall stop short; the cone is not a fixed arc', () => {
  const idx = buildWalkIndex(road);
  const fan = sightFan(idx, { x: 1500, y: 0, z: 0 }, Math.PI / 2, 0.2, { rays: 4 });
  for (const p of fan) assert.ok(Math.hypot(p.x - 1500, p.y) < 300, 'facing the corridor wall');
});

test('minimap mask: transparent and white-outline pixels block, grey floor passes', async () => {
  const { maskFromRgba, maskFloor, sightFan, unitsPerPixel } = await import('../../src/renderer/matchday/sightline.ts');
  const n = 100; const rgba = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4;
    const floor = y >= 40 && y < 60;               // a horizontal corridor (rows 40..59)
    const outline = floor && x === 80;              // a white wall line across it at column 80
    rgba[i] = rgba[i + 1] = rgba[i + 2] = outline ? 250 : 110; rgba[i + 3] = floor ? 255 : 0;
  }
  const mask = maskFromRgba(rgba, n);
  // identity-ish transform: minimapX = gameY/1000, minimapY = gameX/1000 → 10 game units per pixel
  const t = { xMultiplier: 0.001, yMultiplier: 0.001, xScalarToAdd: 0, yScalarToAdd: 0 };
  const test = maskFloor(mask, t);
  assert.equal(unitsPerPixel(mask, t), 10);
  assert.ok(test(500, 100, 0));   // row 50, col 10: floor
  assert.ok(!test(200, 100, 0));  // row 20: outside (transparent)
  // look along +gameY (= +minimap x) from col 10: stops at the white line at col 80
  const fan = sightFan(test, { x: 500, y: 100, z: 0 }, Math.PI / 2, 0.001, { rays: 2, step: 5, maxMiss: 1, maxRange: 2000 });
  const end = fan[1]!.y;
  assert.ok(end > 750 && end < 800, `stops at the outline, got ${end}`);
});
