// Footstep cues on the player view follow the engine's distance rule, not zone adjacency.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canHear, PERCEPTION } from '../../src/renderer/matchday/visibility.ts';

const zones: Record<string, { position: { x: number; y: number; z: number } }> = {
  near: { position: { x: 3000, y: 0, z: 0 } },
  far: { position: { x: 9000, y: 0, z: 0 } },
};
// nav stub: everything "audible" by graph — the old bug showed far footsteps because of this
const nav = { zone: (id: string) => zones[id], audible: () => 1 } as never;

test('footsteps: heard inside the engine radius, not beyond it', () => {
  const me = { x: 0, y: 0, z: 0 };
  assert.ok(canHear(nav, 'here', { zone: 'near', kind: 'footstep' }, me));
  assert.ok(!canHear(nav, 'here', { zone: 'far', kind: 'footstep' }, me), `> ${PERCEPTION.footstepRadiusUnits}uu is silent`);
  assert.ok(!canHear(nav, 'here', { zone: 'near', kind: 'footstep' }), 'no listener position → not heard');
});

test('graph sounds (gunfire) still use propagation', () => {
  assert.ok(canHear(nav, 'here', { zone: 'far', kind: 'gunfire' }, { x: 0, y: 0, z: 0 }));
});
