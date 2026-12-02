// Skill identification: engine ability id ("<slug>:<slot>") → agent / skill / kind / radius / duration.
// The classifier is pure; here we validate it against the REAL @pv/game-data effect bundle (read from
// disk, so the test runner needs no JSON import hook) plus a few hand-checked ids from the task brief.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  buildAbilityIndex, classifyKind, lookupAbility, normAgentSlug, parseAbilityId, styleFor, themedAgents,
  buildAbilityNameIndex, lookupAbilityByName, normAbilityName,
  type AbilityEffectRow,
} from '../../src/renderer/screens/matchday/ability-data.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const effects = JSON.parse(readFileSync(path.resolve(here, '../../../../packages/game-data/data/ability-effects.json'), 'utf8')) as AbilityEffectRow[];
const index = buildAbilityIndex(effects);

test('ability ids parse into normalised agent slug + slot (KAY/O aliases to kay-o)', () => {
  assert.deepEqual(parseAbilityId('omen:Ability2'), { slug: 'omen', slot: 'Ability2' });
  assert.deepEqual(parseAbilityId('kayo:Grenade'), { slug: 'kay-o', slot: 'Grenade' });
  assert.deepEqual(parseAbilityId('kay-o:Ultimate'), { slug: 'kay-o', slot: 'Ultimate' });
  assert.equal(normAgentSlug('KAY/O'), 'kay-o');
});

test('classifyKind uses effectTypes first (smoke > wall > area > flash > orb)', () => {
  assert.equal(classifyKind(['smoke'], 'Dark Cover', true), 'smoke');
  assert.equal(classifyKind(['slow', 'smoke'], 'Poison Cloud', true), 'smoke'); // smoke wins over slow
  assert.equal(classifyKind(['slow', 'wall'], 'Toxic Screen', null), 'wall');
  assert.equal(classifyKind(['slow', 'molly'], 'Snake Bite', null), 'area');
  assert.equal(classifyKind(['flash'], 'Flashpoint', null), 'flash');
  assert.equal(classifyKind(['recon'], 'Spycam', null), 'orb');
});

test('classifyKind falls back to the name ONLY when effectTypes are empty', () => {
  // Cypher's Cyber Cage ships [] effectTypes but is a vision cage.
  assert.equal(classifyKind([], 'Cyber Cage', null), 'smoke');
  // Omen's Shrouded Step is a movement teleport: its name says "shroud" but effectTypes=['movement'],
  // so it must stay 'orb' (the name must not override a present, non-smoke effect type).
  assert.equal(classifyKind(['movement'], 'Shrouded Step', null), 'orb');
  assert.equal(classifyKind(['recon'], 'Owl Drone', null), 'orb');
});

// The task's named utility, resolved from the real bundle: kind + metre radius + ms duration.
const CASES: Array<{ id: string; agent: string; name: string; kind: string; radiusM: number | null; durationMs: number | null }> = [
  { id: 'omen:Ability2', agent: 'omen', name: 'Dark Cover', kind: 'smoke', radiusM: 4.1, durationMs: 15000 },
  { id: 'brimstone:Ability2', agent: 'brimstone', name: 'Sky Smoke', kind: 'smoke', radiusM: 4.15, durationMs: 19250 },
  { id: 'astra:Ability2', agent: 'astra', name: 'Nebula', kind: 'smoke', radiusM: null, durationMs: 14250 },
  { id: 'viper:Ability1', agent: 'viper', name: 'Poison Cloud', kind: 'smoke', radiusM: 4.5, durationMs: null },
  { id: 'viper:Ability2', agent: 'viper', name: 'Toxic Screen', kind: 'wall', radiusM: null, durationMs: null },
  { id: 'viper:Grenade', agent: 'viper', name: 'Snake Bite', kind: 'area', radiusM: 4.5, durationMs: 6500 },
  { id: 'harbor:Ability2', agent: 'harbor', name: 'Cove', kind: 'smoke', radiusM: 4.6, durationMs: 19250 },
  { id: 'clove:Ability2', agent: 'clove', name: 'Ruse', kind: 'smoke', radiusM: 4, durationMs: 14000 },
  { id: 'jett:Grenade', agent: 'jett', name: 'Cloudburst', kind: 'smoke', radiusM: 3.35, durationMs: 2500 },
  { id: 'sage:Grenade', agent: 'sage', name: 'Barrier Orb', kind: 'wall', radiusM: null, durationMs: 40000 },
  { id: 'phoenix:Grenade', agent: 'phoenix', name: 'Blaze', kind: 'wall', radiusM: null, durationMs: 8000 },
  { id: 'phoenix:Ability1', agent: 'phoenix', name: 'Hot Hands', kind: 'area', radiusM: 4.5, durationMs: 4000 },
  { id: 'brimstone:Ability1', agent: 'brimstone', name: 'Incendiary', kind: 'area', radiusM: 4.5, durationMs: 8000 },
  { id: 'omen:Ability1', agent: 'omen', name: 'Paranoia', kind: 'flash', radiusM: 7.5, durationMs: 2000 },
  { id: 'cypher:Ability1', agent: 'cypher', name: 'Cyber Cage', kind: 'smoke', radiusM: 3.72, durationMs: 7250 },
];

test('every task-named ability resolves to the right agent / skill / kind / radius / duration', () => {
  for (const c of CASES) {
    const info = lookupAbility(index, c.id);
    assert.ok(info, `missing ${c.id}`);
    assert.equal(info!.agentSlug, c.agent, `${c.id} agent`);
    assert.equal(info!.name, c.name, `${c.id} name`);
    assert.equal(info!.kind, c.kind, `${c.id} kind`);
    assert.equal(info!.radiusM, c.radiusM, `${c.id} radiusM`);
    assert.equal(info!.durationMs, c.durationMs, `${c.id} durationMs`);
  }
});

test('lookup works with the KAY/O id both spellings resolve to the same info', () => {
  const a = lookupAbility(index, 'kay-o:Grenade');
  const b = lookupAbility(index, 'kayo:Grenade');
  assert.ok(a && b);
  assert.equal(a!.name, b!.name);
  assert.equal(a!.name, 'FRAG/ment');
  assert.equal(a!.kind, 'area');
});

test('unknown ids resolve to null (the caller keeps its heuristic fallback)', () => {
  assert.equal(lookupAbility(index, 'nope:Ability1'), null);
  assert.equal(lookupAbility(index, ''), null);
  assert.equal(lookupAbility(index, undefined), null);
});

test('styleFor gives each themed agent its own colour, and a flash is near-white with the agent rim', () => {
  const omen = styleFor('omen', 'smoke');
  const viper = styleFor('viper', 'smoke');
  assert.notEqual(omen.color, viper.color); // Omen violet vs Viper green
  assert.equal(styleFor('omen', 'flash').color, 0xffffff);
  assert.notEqual(styleFor('omen', 'flash').edge, styleFor('viper', 'flash').edge);
  // an unknown agent falls back to the per-kind default but still renders
  assert.ok(styleFor('nobody', 'smoke').color);
});

test('every real agent id in the bundle classifies without throwing', () => {
  for (const e of effects) {
    const info = lookupAbility(index, e.abilityId);
    assert.ok(info, `unresolved ${e.abilityId}`);
    assert.ok(['smoke', 'wall', 'area', 'flash', 'orb'].includes(info!.kind));
  }
  assert.ok(themedAgents().includes('omen'));
});

test('ability-name index resolves a dumped skill-model folder → casting agent + kind', () => {
  const nameIndex = buildAbilityNameIndex(effects);
  assert.equal(normAbilityName('Owl Drone'), 'owldrone');
  assert.equal(normAbilityName('owl-drone'), 'owldrone');
  // Sova's Owl Drone is a recon device → 'orb'; the folder name (hyphenated/underscored) still resolves.
  const owl = lookupAbilityByName(nameIndex, 'owl-drone');
  assert.ok(owl, 'owl drone resolved');
  assert.equal(owl!.agentSlug, 'sova');
  // Viper's Toxic Screen is a wall; the lookup tolerates a version suffix via the "contains" pass.
  const toxic = lookupAbilityByName(nameIndex, 'toxic_screen_v2');
  assert.ok(toxic && toxic.agentSlug === 'viper' && toxic.kind === 'wall', `toxic screen → viper wall (${JSON.stringify(toxic)})`);
  // an unknown decoration (plushie) resolves to nothing → the wizard leaves it 미지정.
  assert.equal(lookupAbilityByName(nameIndex, 'teddy-bear-plushie'), null);
  assert.equal(lookupAbilityByName(nameIndex, ''), null);
});
