// Ability visuals (shape / size / life curve) and the flash blind envelope — the pure layer both the
// 3D team cams and the 2D tactical map draw from. Validated against the real game-data bundle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildAbilityIndex, lookupAbility, styleFor, type AbilityEffectRow } from '../../src/renderer/screens/matchday/ability-data.ts';
import { abilityVisual, envelope, wallEndpoints } from '../../src/renderer/screens/matchday/ability-visual.ts';
import { blindAt, blindHeld, facingStrength, revealsAt, BLIND_TAIL_MS, REVEAL_DEFAULT_MS } from '../../src/renderer/matchday/blind.ts';
import { abilityDetailOf } from '../../src/renderer/matchday/timeline.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const effects = JSON.parse(readFileSync(path.resolve(here, '../../../../packages/game-data/data/ability-effects.json'), 'utf8')) as AbilityEffectRow[];
const index = buildAbilityIndex(effects);

const vis = (id: string, at = { x: 1000, y: 0, z: 0 }, from: { x: number; y: number; z: number } | null = { x: 0, y: 0, z: 0 }) => {
  const info = lookupAbility(index, id);
  assert.ok(info, `${id} is in game-data`);
  return abilityVisual({ abilityId: id, at, from }, info, info.kind, styleFor(info.agentSlug, info.kind), info.radiusM ?? 4, info.durationMs ?? 8000);
};

test('smokes: game-data radius and duration, open-aim lift; sky smokes do not fly in', () => {
  const omen = vis('omen:Ability2');
  assert.equal(omen.shape, 'smoke');
  assert.equal(omen.radiusM, 4.1);
  assert.equal(omen.liftM, 0.65);
  assert.ok(omen.startMs >= 0, 'Omen smoke is placed, not thrown');
  assert.ok(omen.fadeMs - omen.fullMs === 15000, 'holds full size for the game-data duration');
  const jett = vis('jett:Grenade');
  assert.equal(jett.radiusM, 3.35);
  assert.ok(jett.startMs < 0, 'Cloudburst is thrown: it flies in before the cast lands it');
  assert.equal(jett.fadeMs - jett.fullMs, 2500);
  // Astra has no radius in game-data → open-aim 4.75
  assert.equal(vis('astra:Ability2').radiusM, 4.75);
});

test('walls run along the throw (Viper) or stand across it (Sage), at their true length', () => {
  const viper = vis('viper:Ability2', { x: 1500, y: 0, z: 0 });
  assert.equal(viper.shape, 'wall');
  const w = viper.wall!;
  assert.deepEqual([w.a.x, w.a.y], [0, 0], 'starts at the caster');
  assert.ok(Math.abs(Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) - 4200) < 1e-6, '42 m long');
  assert.ok(Math.abs(w.b.y) < 1e-6, 'along the throw');
  const sage = vis('sage:Grenade', { x: 800, y: 0, z: 0 });
  const s = sage.wall!;
  assert.ok(Math.abs(s.a.x - 800) < 1e-6 && Math.abs(s.b.x - 800) < 1e-6, 'across the throw at the landing');
  assert.ok(Math.abs(Math.abs(s.b.y - s.a.y) - 1050) < 1e-6);
  assert.equal(s.grow, 'rise');
  assert.equal(vis('neon:Grenade').wall!.pairGapM, 4.6);
  // a landing beyond reach centres the wall on it
  const far = wallEndpoints({ lengthM: 10, mode: 'forward' }, { x: 0, y: 0, z: 0 }, { x: 5000, y: 0, z: 0 }, { x: 1, y: 0 });
  assert.deepEqual([far.a.x, far.b.x], [4500, 5500]);
});

test('mollies, flashes, recon and devices', () => {
  const molly = vis('brimstone:Ability1');
  assert.equal(molly.shape, 'area'); assert.equal(molly.radiusM, 4.5); assert.equal(molly.look, 'fire');
  assert.equal(molly.endMs, 8000);
  const flash = vis('phoenix:Ability2');
  assert.equal(flash.shape, 'flash');
  assert.ok(flash.startMs < 0 && flash.startMs >= -600, 'flies for at most the fuse before the pop at the cast');
  assert.ok(flash.endMs <= 600);
  const bolt = vis('sova:Ability2');
  assert.equal(bolt.shape, 'recon'); assert.equal(bolt.radiusM, 30); assert.equal(bolt.pulses, 2);
  const wire = vis('cypher:Grenade');
  assert.equal(wire.shape, 'device'); assert.ok(wire.persistent); assert.equal(wire.wireM, 7);
});

test('envelope: in flight, bloom, hold, fade, gone', () => {
  const jett = vis('jett:Grenade');
  assert.ok(envelope(jett, jett.startMs - 1).on === false);
  const fl = envelope(jett, jett.startMs / 2);
  assert.ok(fl.on && fl.flight > 0.4 && fl.flight < 0.6);
  const mid = envelope(jett, jett.fullMs + 100);
  assert.equal(mid.grow, 1); assert.equal(mid.alpha, 1); assert.equal(mid.flight, -1);
  const fading = envelope(jett, (jett.fadeMs + jett.endMs) / 2);
  assert.ok(fading.alpha > 0.3 && fading.alpha < 0.7);
  assert.equal(envelope(jett, jett.endMs).on, false);
});

test('blind: held for the engine blind, clears over the tail, only for the named player', () => {
  const uses = [{ tMs: 1000, playerId: 'atk2', abilityId: 'phoenix:Ability2', pos: { x: 500, y: 0, z: 0 }, blinded: ['def1'], blindMs: 1500 }];
  assert.equal(blindAt(uses, 'def2', 1500), null);
  const held = blindAt(uses, 'def1', 1500, 0, { x: 0, y: 0, z: 0 })!;
  assert.equal(held.phase, 'hold'); assert.equal(held.level, 1); assert.equal(held.agent, 'phoenix');
  assert.equal(blindHeld(uses, 'def1', 2499), true);
  const tail = blindAt(uses, 'def1', 2500 + BLIND_TAIL_MS / 2)!;
  assert.equal(tail.phase, 'tail'); assert.ok(tail.level > 0 && tail.level < 1);
  assert.equal(blindHeld(uses, 'def1', 2600), false);
  assert.equal(blindAt(uses, 'def1', 2500 + BLIND_TAIL_MS), null);
  // rays toward the pop fade over the last quarter of the hold
  assert.ok(blindAt(uses, 'def1', 1000 + 1500 * 0.95)!.rays < 0.05);
  // looking 70° away: still a blind (the engine said so), but softer
  const side = blindAt(uses, 'def1', 1500, (70 * Math.PI) / 180, { x: 0, y: 0, z: 0 })!;
  assert.ok(side.level < 1 && side.level >= 0.62);
  assert.equal(facingStrength(10), 1);
});

test('reveals: only the casting team sees them, for the recorded (or default) length', () => {
  const uses = [
    { tMs: 1000, playerId: 'atk3', abilityId: 'sova:Ability2', pos: { x: 0, y: 0, z: 0 }, revealed: ['def1', 'def4'], revealMs: 1500 },
    { tMs: 1000, playerId: 'def2', abilityId: 'fade:Ability2', pos: null, revealed: ['atk1'] },
  ];
  const ours = new Set(['atk1', 'atk2', 'atk3', 'atk4', 'atk5']);
  const r = revealsAt(uses, ours, 2000);
  assert.deepEqual([...r.keys()].sort(), ['def1', 'def4']);
  assert.equal(r.get('def1')!.leftMs, 500);
  assert.equal(revealsAt(uses, ours, 2600).size, 0);
  assert.equal(revealsAt(uses, new Set(['def2']), 1000 + REVEAL_DEFAULT_MS - 1).get('atk1')!.leftMs, 1);
});

test('ability event detail: this branch and engine-extension spellings both read', () => {
  assert.deepEqual(abilityDetailOf({ abilityId: 'x', blinded: ['a'], blindMs: 2000 }), { blinded: ['a'], blindMs: 2000 });
  const w = abilityDetailOf({ wallA: { x: 1, y: 2, z: 3 }, wallB: { x: 4, y: 5 }, revealTargets: ['d1'], revealDurationMs: 900, durationMs: 8000, landing: { x: 9, y: 9, z: 0 } });
  assert.deepEqual(w.wall, { a: { x: 1, y: 2, z: 3 }, b: { x: 4, y: 5, z: 0 } });
  assert.deepEqual(w.revealed, ['d1']); assert.equal(w.revealMs, 900); assert.equal(w.durationMs, 8000);
  assert.deepEqual(w.landing, { x: 9, y: 9, z: 0 });
  assert.deepEqual(abilityDetailOf({ endpoints: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }).wall, { a: { x: 0, y: 0, z: 0 }, b: { x: 1, y: 1, z: 0 } });
  assert.deepEqual(abilityDetailOf(undefined), {});
});

test('engine wall endpoints and duration override the derived ones', () => {
  const info = lookupAbility(index, 'viper:Ability2')!;
  const v = abilityVisual({ abilityId: 'viper:Ability2', at: { x: 0, y: 0, z: 0 }, from: null, wall: { a: { x: 0, y: 0, z: 0 }, b: { x: 0, y: 3000, z: 0 } }, durationMs: 9000 }, info, 'wall', styleFor('viper', 'wall'), 4, 8000);
  assert.equal(v.wall!.b.y, 3000);
  assert.equal(v.endMs, 9000);
});
