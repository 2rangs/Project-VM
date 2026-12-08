// valorant-api icon provider: pure mapping + fallback behaviour (no network, no canvas).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { glyphKeys } from '../../src/renderer/screens/matchday/overlays.ts';
import type { IconHandle, IconProvider } from '../../src/renderer/screens/matchday/overlays.ts';
import { ValorantApiIcons, WEAPON_FOR_CLASS, abilityIconKey, normName } from '../../src/renderer/screens/matchday/icons-valorant-api.ts';

test('normName matches game-data slugs to valorant-api display names', () => {
  assert.equal(normName('KAY/O'), 'kayo');
  assert.equal(normName('kayo'), 'kayo');
  assert.equal(normName('Killjoy'), 'killjoy');
});

test('every weapon class the overlays know has a representative weapon', () => {
  const classes = glyphKeys().filter((k) => k.startsWith('weapon:')).map((k) => k.slice(7));
  for (const c of classes) assert.ok((WEAPON_FOR_CLASS as Record<string, string>)[c], `missing ${c}`);
});

test('provider uses loaded textures and falls back to the glyphs for anything missing', () => {
  const glyph = new THREE.Texture();
  const fb: IconProvider = {
    agent: (): IconHandle => ({ texture: glyph, uv: { offset: [0, 0], repeat: [0.1, 0.1] } }),
    weapon: (): IconHandle => ({ texture: glyph, uv: { offset: [0, 0], repeat: [0.1, 0.1] } }),
    ability: (): IconHandle => ({ texture: glyph, uv: { offset: [0, 0], repeat: [0.1, 0.1] } }),
  };
  const jett = new THREE.Texture(), vandal = new THREE.Texture();
  const p = new ValorantApiIcons(fb, new Map([['jett', jett]]), new Map([['rifle', vandal]]));
  assert.equal(p.agent('jett', 'duelist').texture, jett);
  assert.deepEqual(p.agent('jett', 'duelist').uv.repeat, [1, 1]);
  assert.equal(p.agent('omen', 'controller').texture, glyph);
  assert.equal(p.agent(undefined, 'controller').texture, glyph);
  assert.equal(p.weapon('rifle').texture, vandal);
  assert.equal(p.weapon('sniper').texture, glyph);
  assert.equal(p.ability('smoke').texture, glyph);
});

test('an agent without a head icon shows the real role-class icon before the offline fallback', () => {
  const glyph = new THREE.Texture();
  const fb: IconProvider = {
    agent: (): IconHandle => ({ texture: glyph, uv: { offset: [0, 0], repeat: [0.1, 0.1] } }),
    weapon: (): IconHandle => ({ texture: glyph, uv: { offset: [0, 0], repeat: [0.1, 0.1] } }),
    ability: (): IconHandle => ({ texture: glyph, uv: { offset: [0, 0], repeat: [0.1, 0.1] } }),
  };
  const controller = new THREE.Texture(), jett = new THREE.Texture();
  const p = new ValorantApiIcons(fb, new Map([['jett', jett]]), new Map(), new Map(), new Map([['controller', controller]]));
  assert.equal(p.agent('jett', 'duelist').texture, jett);
  assert.equal(p.agent('omen', 'controller').texture, controller);
  assert.equal(p.agent('sage', 'sentinel').texture, glyph);
});

test('abilityIconKey normalises the agent slug (KAY/O ↔ kay-o) and keeps the game-data slot', () => {
  assert.equal(abilityIconKey('omen', 'Ability2'), 'omen:Ability2');
  assert.equal(abilityIconKey('KAY/O', 'Grenade'), 'kayo:Grenade');
  assert.equal(abilityIconKey('kay-o', 'Grenade'), 'kayo:Grenade');
});

test('provider serves per-skill ability icons by agent + slot, else the kind glyph', () => {
  const glyph = new THREE.Texture();
  const fb: IconProvider = {
    agent: (): IconHandle => ({ texture: glyph, uv: { offset: [0, 0], repeat: [0.1, 0.1] } }),
    weapon: (): IconHandle => ({ texture: glyph, uv: { offset: [0, 0], repeat: [0.1, 0.1] } }),
    ability: (): IconHandle => ({ texture: glyph, uv: { offset: [0, 0], repeat: [0.1, 0.1] } }),
  };
  const darkCover = new THREE.Texture();
  const abilities = new Map([[abilityIconKey('omen', 'Ability2'), darkCover]]);
  const p = new ValorantApiIcons(fb, new Map(), new Map(), abilities);
  assert.equal(p.ability('smoke', 'omen', 'Ability2').texture, darkCover);
  assert.deepEqual(p.ability('smoke', 'omen', 'Ability2').uv.repeat, [1, 1]);
  assert.equal(p.ability('smoke', 'omen', 'Ability1').texture, glyph); // no icon for that slot
  assert.equal(p.ability('smoke').texture, glyph); // no agent/slot → glyph
  assert.equal(p.loadedCounts.abilities, 1);
});
